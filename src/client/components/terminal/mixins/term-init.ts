import type { TerminalHost } from './index'
import type { IBuffer, IDisposable, ITerminalOptions, Terminal } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'
import type { ImageAddon } from '@xterm/addon-image'
import type { SearchAddon } from '@xterm/addon-search'
import type { SerializeAddon } from '@xterm/addon-serialize'
import type { DebouncedFunc } from 'lodash-es'
import type { RendererAddon } from '../terminal-render-recovery.mts'
import type { createTerminalRendererLifecycle } from '../terminal-render-lifecycle.mts'
import type { SelectionTerminal } from './term-theme'
import { loadTerminalDependencies } from '../xterm-loader.ts'
import { isEqual, throttle } from 'lodash-es'
import { CommandTrackerAddon } from '../command-tracker-addon.ts'
import { Osc52Addon } from '../osc52-addon.ts'
import { rendererTypes } from '../../../common/constants.ts'
import { isWin } from '../../../common/platform.ts'
import { fileUrlToPath } from '../local-path-links.ts'
import { refsStatic } from '../../common/ref.ts'
import keyControlPressed from '../../../common/key-control-pressed.ts'
import { listenOscNotifications } from '../../../common/osc-notification.ts'

export interface LiveTerminal extends Terminal {
  parent?: TerminalHost | null
  pid?: string
  displayRaw?: boolean
}

// The public search API exposes a match count but no rows or cache invalidation.
interface TerminalSearch extends SearchAddon {
  _resultTracker: { searchResults: readonly { row: number }[] }
  _lineCache: { clear(): void }
}

export interface DisplayFields {
  term?: LiveTerminal | null
  pausedTerm?: Terminal | null
  fitAddon?: FitAddon | null
  cmdAddon?: CommandTrackerAddon | null
  serializeAddon?: SerializeAddon | null
  searchAddon?: TerminalSearch | null
  osc52Addon?: Osc52Addon
  imageAddon?: ImageAddon | null
  webglAddon?: RendererAddon | null
  webglContextLossDisposable?: IDisposable | null
  rendererLifecycle: ReturnType<typeof createTerminalRendererLifecycle> | null
  localPathLinkDisposable?: IDisposable | null
  onOscTitleChange?: DebouncedFunc<(title: string) => void>
  onViewPausedChange?: () => void
  releaseSearchViewport?: ((resume?: boolean) => void) | null
  bufferMode?: IBuffer['type']
  originalFontSize?: number
  _resizeThrottled?: DebouncedFunc<() => void>
}

/**
 * How many matches the search addon highlights (and reports) at once. Its
 * highlight pass re-scans the logical line of every match, so the cost is
 * matches x line length: on an 8000 row buffer the upstream default of 1000
 * took ~3s when the text sat on a handful of very long lines (minified json, a
 * one-line log, an LF-only log that staircases into wrapped rows) and froze the
 * app on every search (#4726). 100 keeps the worst case around 0.1s.
 */
const termSearchHighlightLimit = 100

/**
 * Terminal bootstrap: create the xterm instance, load every addon and wire
 * the handlers that must exist before the connection is opened. Connection
 * setup continues in `socketMixin.remoteInit`.
 */
export const initMixin = {
  async initTerminal () {
    const { themeConfig, tab, config } = this.props
    // Always start with the built-in DOM renderer's theme: the terminal begins
    // on DOM, and the lifecycle controller activates WebGL lazily once it is
    // really visible and re-applies the theme there.
    const tc = this.getRendererThemeConfig(rendererTypes.dom)
    const [Terminal, FitAddon, SerializeAddon, SearchAddon, LigaturesAddon, Unicode11Addon, ImageAddon] =
      await loadTerminalDependencies(tab.enableTerminalImage)
    // The pane may have unmounted while the lazy chunks were loading.
    if (!this.domRef.current) return
    const { scrollback } = config
    const term: LiveTerminal & SelectionTerminal = new Terminal({
      allowProposedApi: true,
      // Old configs or imports can contain a fractional line count.
      scrollback: scrollback != null && Number.isFinite(scrollback) ? Math.max(0, Math.trunc(scrollback)) : undefined,
      rightClickSelectsWord: config.rightClickSelectsWord || false,
      fontFamily: tab.fontFamily || config.fontFamily,
      theme: tc,
      allowTransparency: true,
      wordSeparator: config.terminalWordSeparator,
      // xterm validates cursor styles, including values from imported configs.
      cursorStyle: config.cursorStyle as ITerminalOptions['cursorStyle'],
      cursorBlink: config.cursorBlink,
      fontSize: tab.fontSize || config.fontSize,
      screenReaderMode: config.screenReaderMode
    })

    term.parent = this
    term.open(this.domRef.current)
    this.registerTerminalColorQueryHandlers(term, themeConfig)
    this.fixSelectionColors(term)
    // The theme is intentionally not re-applied here based on
    // config.rendererType: every terminal starts on the DOM renderer, and the
    // WebGL theme is only applied by activateVisibleWebglRenderer once the
    // lifecycle controller really activates WebGL. Applying it during init
    // would contradict the DOM theme set just above.

    this.fitAddon = new FitAddon()
    this.cmdAddon = new CommandTrackerAddon()
    this.serializeAddon = new SerializeAddon()
    this.cmdAddon.onCommandExecuted((cmd) => {
      if (cmd && cmd.trim()) {
        window.store.addCmdHistory(cmd.trim())
      }
    })
    this.cmdAddon.onCwdChanged((cwd) => {
      if (!this.supportsLocalCwd || !this.props.sftpPathFollowSsh) this.setCwd(cwd)
    })
    // A fresh prompt (OSC 633;A) proves the shell is still alive, so an
    // earlier `exit` only left a nested shell. Dropping the exit latch here
    // keeps the next real disconnect from closing the tab (#4629). Shells
    // without integration are covered by `exitCloseWindow` instead.
    this.cmdAddon.onPrompt(() => {
      this.clearUserTypeExit()
      this.startupQueue.onShellPrompt()
    })
    this.searchAddon = new SearchAddon({
      highlightLimit: termSearchHighlightLimit
    }) as TerminalSearch
    // Search selects matches synchronously, including when output or a resize
    // refreshes the results. Keep mouse copying active between searches.
    let searching = false
    const endSearch = () => { searching = false }
    this.searchAddon.onBeforeSearch(() => {
      searching = true
      // An invalid regex can throw before the addon fires onAfterSearch.
      queueMicrotask(endSearch)
    })
    this.searchAddon.onAfterSearch(() => {
      endSearch()
      // xterm's clearSelection leaves its last notified range cached. Forget
      // the search range so selecting the same text by hand still fires an
      // event, without changing the visible selection or search position.
      const selection = term._core?._selectionService
      if (selection?._oldSelectionStart && term.hasSelection()) {
        selection._oldSelectionStart = undefined
        selection._oldSelectionEnd = undefined
      }
    })
    term.onSelectionChange(() => {
      if (!searching) this.onSelection()
    })
    const ligtureAddon = new LigaturesAddon()
    this.searchAddon.onDidChangeResults(this.onSearchResultsChange)
    const unicode11Addon = new Unicode11Addon()
    term.loadAddon(unicode11Addon)
    term.loadAddon(ligtureAddon)
    term.unicode.activeVersion = '11'
    term.loadAddon(this.fitAddon)
    term.loadAddon(this.searchAddon)
    term.loadAddon(this.cmdAddon)
    term.loadAddon(this.serializeAddon)
    this.osc52Addon = new Osc52Addon()
    term.loadAddon(this.osc52Addon)
    if (ImageAddon) {
      this.imageAddon = new ImageAddon({
        pixelLimit: 33554432
      })
      term.loadAddon(this.imageAddon)
    }
    term.onData(this.onData)
    // OSC 0/2: a program (shell, agent) reports its status in the window title.
    // Mirror it onto the tab, throttled so a spinner does not redraw the tab
    // bar on every frame (#4731).
    this.onOscTitleChange = throttle((title: string) => {
      const { tab } = this.props
      if (!this.onClose && !this.oscTitleStopped && tab.oscTitle !== title) {
        window.store.updateTab(tab.id, { oscTitle: title })
      }
    }, 300)
    term.onTitleChange(this.onOscTitleChange)
    // BEL (\x07): ask for attention when the user is not looking at this tab.
    term.onBell(() => window.store.notifyTabBell(this.props.tab.id))
    // OSC 9 and OSC 777: the same, with a message to show (#5149).
    listenOscNotifications(term, message => window.store.notifyTabBell(this.props.tab.id, message))
    term.options.mouseEventsRequireAlt = !!this.props.config.mouseEventsRequireAlt
    term.options.scrollOnEraseInDisplay = !!this.props.config.scrollOnEraseInDisplay
    this.term = term
    // The theme can change while addons load, before componentDidUpdate
    // has a terminal to refresh.
    if (!isEqual(themeConfig, this.props.themeConfig)) {
      this.registerTerminalColorQueryHandlers(term, this.props.themeConfig)
      this.applyTerminalTheme()
    }
    term.onSelectionChange(this.onSelectionChange)
    // xterm intercepts only an explicit false. A shortcut can also return void.
    term.attachCustomKeyEventHandler(event => this.handleKeyboardEvent(event) !== false)
    this.initOsc8LinkHandler(term)
    // Every terminal starts on the built-in DOM renderer; only a really
    // visible one gets WebGL, activated lazily by the lifecycle controller on
    // the next animation frame. A hidden terminal still connects its
    // SSH/socket as usual, it just does not hold a WebGL context. Activation is
    // never awaited here: WebGL load latency must not block the
    // restoreReloadScreen() and remoteInit() calls below.
    this.rendererLifecycleReady = true
    this.setupRendererLifecycle()
    this.reconcileRenderer('initial')
      .catch(error => console.error('initial renderer reconcile failed', error))
    // Do not fit while the container is invisible (hidden tab, display:none):
    // 0 columns would wrap the shell prompt character by character. The fit is
    // redone by fitAndRefresh() once the tab is visible.
    if (this.isElementVisible()) {
      this.fitAddon.fit()
    }
    await this.restoreReloadScreen(term)
    await this.remoteInit(term)
  },

  onSelectionChange () {
    const view = this.getVisibleTerminal()
    if (!view) return
    const hasSelection = view.hasSelection()
    const txt = hasSelection ? view.getSelection().trim() : ''
    this.setState({ hasSelection })
    refsStatic.get('unix-timestamp-tooltip')?.onSelection(txt)
  },

  /**
   * OSC 8 hyperlinks. xterm drops every non-http URI before it is activated
   * unless a handler opts in, so `file://` links printed by a tool did nothing.
   * `allowNonHttpProtocols` only becomes safe because the handler below
   * forwards `file:` to the file manager and http(s) to the browser, and
   * ignores every other scheme - `shell.openExternal` would happily hand
   * `smb:`/`search-ms:`/... to the OS (#4737).
   */
  initOsc8LinkHandler (term: Terminal) {
    if (!term || !term.options) {
      return
    }
    term.options.linkHandler = {
      allowNonHttpProtocols: true,
      activate: (event, url) => this.activateOsc8Link(event, url)
    }
  },

  /**
   * One click gate for everything clickable in the terminal: web links, OSC 8
   * hyperlinks and local file paths all follow `ctrlOrMetaOpenTerminalLink`.
   * With it on, only ctrl/cmd+click activates; with it off, a plain click does.
   * A right click is never an activation, so the context menu keeps working on
   * top of a link.
   */
  shouldActivateTerminalLink (event: MouseEvent) {
    if (event?.button === 2) {
      return false
    }
    return !this.props.config.ctrlOrMetaOpenTerminalLink ||
      !!keyControlPressed(event)
  },

  activateOsc8Link (event: MouseEvent, url: string) {
    const text = String(url || '')
    if (/^https?:\/\//i.test(text)) {
      if (this.shouldActivateTerminalLink(event)) {
        window.openLink(text)
      }
      return
    }
    if (!this.canLinkLocalPaths() || !this.shouldActivateTerminalLink(event)) {
      return
    }
    const path = fileUrlToPath(text, { isWin })
    if (path) {
      window.pre.showItemInFolder(path)
    }
  },

  webLinkHandler (event: MouseEvent, url: string) {
    if (event?.button === 2) {
      return false
    }
    if (this.shouldActivateTerminalLink(event)) {
      window.openLink(url)
    }
    return undefined
  },

  /**
   * Ctrl+click on a local file path reveals it in the file manager (#4737).
   * The ctrl/cmd requirement follows `ctrlOrMetaOpenTerminalLink`, exactly like
   * a printed web link, so the user has one rule to remember.
   *
   * Local tabs only: a path printed by an ssh/telnet/serial session belongs to
   * the far machine, and the web build has no file manager to reveal it in.
   * Registered per connection, so a reconnect replaces the previous provider
   * instead of stacking a second one that would open the same folder twice.
   */
  async initLocalPathLinks (term: Terminal) {
    this.localPathLinkDisposable?.dispose()
    this.localPathLinkDisposable = null
    if (!this.canLinkLocalPaths()) {
      return
    }
    try {
      const { LocalPathLinkProvider } = await import('../local-path-link-provider')
      this.localPathLinkDisposable = term.registerLinkProvider(
        new LocalPathLinkProvider({
          term,
          isWin,
          getCwd: () => this.getLinkCwd(),
          openPath: path => window.pre.showItemInFolder(path),
          shouldActivate: event => this.shouldActivateTerminalLink(event)
        })
      )
    } catch (err) {
      // a failed chunk fetch must not take the session down with it: the
      // terminal simply stays without local path links
      console.error('local path links unavailable', err)
    }
  },

  canLinkLocalPaths () {
    // the web app runs on another machine: a "local" path there is not on the
    // user's disk and it has no file manager to reveal it in
    return !window.et?.isWebApp &&
      this.isLocal() &&
      !!(window.pre && window.pre.showItemInFolder)
  }
} satisfies ThisType<TerminalHost>
