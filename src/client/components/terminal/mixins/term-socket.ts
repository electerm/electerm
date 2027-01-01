import type { TerminalHost, TerminalProps, TerminalState } from './index'
import type { LiveTerminal } from './term-init'
import type { DebouncedFunc } from 'lodash-es'
import type { SendResult, TerminalEndpoint, TerminalSocket } from '../../../types/socket'
import type { PendingTabMove, TerminalSnapshot } from '../../../types/tab-move'
import type { StartupInput } from '../../../types/terminal-startup'
import type AttachAddon from '../attach-addon-custom'
import type { createTriggerManager } from '../automation'
import type { ExitStatus } from '../session-end'
import type { BroadcastTarget } from '../startup-broadcast'
import {
  statusMap,
  isWin,
  isMac,
  terminalSerialType,
  paneMap
} from '../../../common/constants.ts'
import { terminalSessionOptions } from '../../../models/session.ts'
import { credentialsFromProvider, connectedToProvider } from '../../../common/credential-provider.tsx'
import { credentialOptions } from '../../../common/credential-provider-utils.ts'
import { refs, sharedSshRequests, pendingTabMoves, getSftpRef } from '../../common/ref.ts'
import { createTerm, resizeTerm } from '../terminal-apis.ts'
import { ZmodemClient } from '../zmodem-client.ts'
import { TrzszClient } from '../trzsz-client.ts'
import { XmodemClient } from '../xmodem-client.ts'
import { loadAttachAddon, loadWebLinksAddon } from '../xterm-loader.ts'
import { openTerminalSocket, ownSession, releaseSession, releaseUnusedSession } from '../terminal-transport.ts'
import { bindTerminalSocket, installSocketSender, listenForSessionStatus } from '../terminal-socket-events.ts'
import { scheduleReconnect, cancelReconnect } from '../terminal-reconnect.ts'
import { KeywordHighlighterAddon } from '../highlight-addon.ts'
import {
  createTerminalReloadState,
  getAlternateBufferSnapshot,
  shouldCaptureTerminalReloadState
} from '../ssh-reload-state.ts'
import { getStartupDirectory } from '../startup-directory.ts'
import { captureBroadcastTargets, broadcastToTargets } from '../startup-broadcast.ts'
import {
  needsInteractiveInput,
  clearNeedsInteractiveInput
} from '../interactive-prompt-state.ts'
import { decideSessionEnd } from '../session-end.ts'
import { openBookmarkSession } from '../../../common/bookmark-password.ts'
import getSourceBookmark from '../../../common/get-source-bookmark.ts'
import { serialEncoding } from '../../bookmark-form/common/encodes.ts'

export interface SessionFields {
  pid: string
  port?: number
  localShell?: string
  initialCwd?: string
  sessionEndpoint?: TerminalEndpoint
  sessionExit?: ExitStatus | null
  supportsLocalCwd?: boolean
  supportsStartupCwd?: boolean
  fileSessionLifetime?: AbortController
  sshShareToken?: string | null
  credentials?: Awaited<ReturnType<typeof credentialsFromProvider>>
  sharedOpenFailed?: boolean
  resumingMove?: boolean
  oscTitleStopped?: boolean
  userTypeExit?: boolean
  userTypeExitAt: number
  sendingBatchInput?: boolean
  sendControl(data: StartupInput): SendResult
  encode?: string
  _keepaliveEnabled?: boolean
  nextFeedAt?: number
  _notifyOnDataDebounced?: DebouncedFunc<() => void> | null
  attachAddon?: AttachAddon | null
  triggerManager?: ReturnType<typeof createTriggerManager> | null
  keywordAddon?: KeywordHighlighterAddon | null
  zmodemClient?: ZmodemClient | null
  trzszClient?: TrzszClient | null
  xmodemClient?: XmodemClient | null
}

interface AttachOptions extends Pick<TerminalSnapshot, 'input' | 'triggers' | 'highlights'> {
  moved?: boolean
  executable?: string
}

type SessionTab = TerminalProps['tab']

interface BroadcastRef {
  socket?: BroadcastTarget['socket'] | null
  props?: { tab: { pane: string } }
}

const execKey = isWin ? 'execWindows' : isMac ? 'execMac' : 'execLinux'

// Expands \n \t \r \\ and \xHH hex byte escapes, used to let users type
// control bytes (e.g. \x01 = Ctrl+A) in the serial "closeSequence" field.
function expandCloseSequence (text: string) {
  let result = ''
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) {
      const next = text[i + 1]
      if (next === 'n') {
        result += '\n'
        i++
      } else if (next === 't') {
        result += '\t'
        i++
      } else if (next === 'r') {
        result += '\r'
        i++
      } else if (next === '\\') {
        result += '\\'
        i++
      } else if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 2, i + 4))) {
        result += String.fromCharCode(parseInt(text.slice(i + 2, i + 4), 16))
        i += 3
      } else {
        result += text[i]
      }
    } else {
      result += text[i]
    }
  }
  return result
}

/**
 * Session lifecycle: opening the pty/ssh session over its websocket, error
 * and reconnect handling, input broadcast, and the screen snapshot used to
 * restore a shell session (ssh, local, telnet, serial) after a reload.
 */
export const socketMixin = {
  buildWsUrl (port?: number) {
    const { host, tokenElecterm } = this.props.config
    const { id } = this.props.tab
    if (window.et.buildWsUrl) {
      return window.et.buildWsUrl(
        host,
        port,
        tokenElecterm,
        id
      )
    }
    return `ws://${host}:${port}/terminals/${id}?token=${tokenElecterm}`
  },

  cancelTabMove () {
    const move = pendingTabMoves.get(this.props.tab)
    if (!move) return
    pendingTabMoves.delete(this.props.tab)
    window.pre.runGlobalAsync('claimTab', move.ticket, false).catch(window.store.onError)
    return true
  },

  async resumeTabMove (term: LiveTerminal, { ticket, snapshot }: PendingTabMove) {
    const { tab } = this.props
    if (!('screen' in snapshot)) throw new Error('Expected a terminal snapshot')
    const [{ restoreMovedScreen }] = await Promise.all([
      import('../terminal-move'),
      tab.enableSsh !== false && loadAttachAddon()
    ])
    if (this.onClose) return
    if (snapshot.zoom) this.zoom(snapshot.zoom - term.options.fontSize!)
    // Restore at the original dimensions before fitting the new pane.
    await restoreMovedScreen(term, snapshot)
    if (this.onClose) return
    // The widget may have started in a different window. Its next poll can
    // reach this document as soon as the main process accepts the claim.
    if (snapshot.backgroundTasks?.length) window.store.initMcpHandler()
    const endpoint = await window.pre.runGlobalAsync('claimTab', ticket, true)
    pendingTabMoves.delete(tab)
    if (!endpoint || endpoint === true) {
      if (!this.onClose) window.store.delTab(tab.id)
      return
    }
    if (this.onClose) return releaseSession(endpoint)
    window.store.restoreMcpBackgroundTasks(tab.id, snapshot.backgroundTasks)
    if (tab.enableSsh === false) {
      this.fileSessionLifetime = new AbortController()
      ownSession(endpoint, window.et, this.fileSessionLifetime.signal)
    }
    this.localShell = snapshot.localShell
    this.initialCwd = snapshot.initialCwd
    Object.assign(this.cmdAddon!, snapshot.tracker)
    Object.assign(this.startupQueue, snapshot.startup)
    if (snapshot.tracker.cwd) this.setCwd(snapshot.tracker.cwd)
    const { input, triggers, highlights } = snapshot
    if (input) this.restoreOutputActivity(input)
    return this.attachSession(term, endpoint, tab, { moved: true, input, triggers, highlights })
  },

  async remoteInit (term?: LiveTerminal | null) {
    if (term === undefined) term = this.term
    if (this.onClose || !term) return
    this.oscTitleStopped = false
    this.setState({
      loading: true,
      terminalError: null,
      sessionStopped: false
    })
    const move = pendingTabMoves.get(this.props.tab)
    if (move) return this.resumeTabMove(term, move)
    const { cols, rows } = term
    const { config, logName, sessionOptions } = this.props
    // Applying a profile preserves the tab identity and terminal fields.
    const tab = window.store.applyProfileToTabs(this.props.tab || {}) as SessionTab
    const { srcId, from = 'bookmarks', id } = tab
    // A fresh attempt: any "needs input" mark belongs to the previous one.
    clearNeedsInteractiveInput(id)
    const { options: opts, localShell } = terminalSessionOptions(tab, config, {
      cols,
      rows,
      logName,
      sessionLogPath: this.state.logPath,
      extra: sessionOptions,
      execKey
    })
    // cd() uses the spawned executable to pick CMD or PowerShell syntax.
    this.localShell = localShell
    if (tab.type === terminalSerialType) {
      opts.encode = serialEncoding(this.props.tab.encode)
    }
    if (!tab.host) {
      // The local pty is spawned in this directory (server/session-local.js).
      // A restored session resumes its saved cwd here instead of starting in
      // the bookmark directory and waiting for the startup queue to type a
      // `cd` after shell integration is ready. The server still validates the
      // path and falls back to the home directory, so a stale saved directory
      // cannot break the spawn.
      opts.startDirectoryLocal = getStartupDirectory({
        tab,
        config,
        local: true,
        restorable: this.isShellTerminal(),
        initFolder: window.initFolder
      })
    }
    const liveTab = window.store.tabs.find(t => t.id === id)
    const source = liveTab && sharedSshRequests.get(liveTab)
    if (liveTab) sharedSshRequests.delete(liveTab)
    this.sshShareToken = null
    if (source) {
      opts.shareFrom = source
    } else {
      this.credentials = await credentialsFromProvider(tab)
      Object.assign(opts, credentialOptions(this.credentials, tab.type))
    }
    const isAutoReconnect = !source && !!(tab.autoReConnect && this.props.config.autoReconnectTerminal)
    const desktop = !!window.et.openSessionSocket
    // Port output can follow the open acknowledgement immediately. Have
    // xterm's lazy attach dependency ready before starting the session.
    if (desktop && opts.enableSsh !== false) await loadAttachAddon()
    if (this.onClose) return
    if (desktop && opts.enableSsh === false) this.fileSessionLifetime = new AbortController()
    const r = await openBookmarkSession(opts, window.store, () => createTerm(opts, this.fileSessionLifetime?.signal))
      .catch(err => {
        if (!isAutoReconnect) {
          this.sharedOpenFailed = !!source
          const text = err.message
          this.handleError({ message: text, from, srcId })
        }
      })
    if (this.onClose) {
      releaseUnusedSession(r, window.et, port => this.buildWsUrl(port))
      return
    }
    if (!r) {
      this.setState({ loading: false })
      if (isAutoReconnect && !needsInteractiveInput(id)) {
        this.scheduleAutoReconnect(3000)
        return
      }
      this.setStatus(statusMap.error)
      // The pane is dead even though the socket never opened. The notice itself
      // stays hidden while `terminalError` is set - the error alert is already
      // the message.
      this.setState({ sessionStopped: true })
      return
    }
    if (!source) connectedToProvider(tab, this.credentials)
    return this.attachSession(term, r, tab, { executable: opts[execKey] })
  },

  async attachSession (term: LiveTerminal, r: TerminalEndpoint, tab: SessionTab, { moved, input, triggers, highlights, executable }: AttachOptions) {
    const { id, displayRaw } = tab
    const desktop = !!window.et.openSessionSocket
    this.supportsLocalCwd = r.supportsLocalCwd === true
    // Older servers support background cwd following but not the one-shot
    // startup query. Never send an unknown control frame into their PTY.
    this.supportsStartupCwd = r.supportsStartupCwd === true
    this.port = r.port
    this.sessionEndpoint = r
    this.sshShareToken = r.shareToken
    getSftpRef(id)?.initData(id, r.port, r)
    term.pid = id
    this.pid = id
    if (tab.enableSsh === false) {
      this.setState({ loading: false })
      this.setStatus(statusMap.success)
      if (desktop) return
    }
    // The ticket has been consumed, but this pane cannot yet accept input.
    this.resumingMove = !!moved
    // Only a live move can carry a submitted logout. Keep its original
    // deadline even if the remote shell is still running its exit hooks.
    this.userTypeExitAt = input?.exitAt || 0
    this.userTypeExit = !!this.userTypeExitAt
    this.resetTypedLine()
    // The PTY still owns this input. Do not copy keystrokes or interpret
    // Ctrl+D as an empty-line EOF until the user clears or submits the line.
    if (input?.pending) this.typedLine!.trusted = false
    this.sessionExit = null
    // Only SSH shells get a shareToken, and only desktop ports pace output.
    const flowControlled = desktop && !!r.shareToken
    term.displayRaw = displayRaw
    // The user may have edited the rules while the connection was opening.
    this.keywordAddon = new KeywordHighlighterAddon(
      this.props.config.keywords, () => this.props.config.disableKeywordHighlight, flowControlled, highlights
    )
    term.loadAddon(this.keywordAddon)
    const socket = openTerminalSocket(r, window.et, port => this.buildWsUrl(port))
    bindTerminalSocket(this, term, socket, { desktop, tab, moved, input, triggers, executable })
    term.onResize(this.onResizeTerminal)
    // xterm 6.x exposes buffer change as a public event (IBufferNamespace.onBufferChange).
    // Previously this reached into the private _onBufferChange._listeners array.
    term.buffer.onBufferChange(this.onBufferChange)
    this.zmodemClient = new ZmodemClient(this)
    this.zmodemClient.init(socket)
    this.trzszClient = new TrzszClient(this)
    this.trzszClient.init(socket)
    this.xmodemClient = new XmodemClient(this)
    this.xmodemClient.init(socket)
    const WebLinksAddon = await loadWebLinksAddon()
    term.loadAddon(new WebLinksAddon(this.webLinkHandler))
    await this.initLocalPathLinks(term)
    // 仅在可见时 fit，隐藏标签跳过，避免 0 列损坏提示符。
    if (this.isElementVisible()) {
      this.fitAddon!.fit()
    }
    // Force-send the current size now that `this.pid` is finally valid.
    // A resize may already have fired earlier (e.g. from the tab-becomes-
    // visible fit in componentDidUpdate, which can run before createTerm()
    // resolves) while this.pid was still undefined - the backend silently
    // drops resize calls for an unknown pid. If that earlier call already
    // updated term.cols/rows locally, xterm's resize() no-ops on the next
    // fit() (dims unchanged) and never fires onResize again, so the
    // backend pty would otherwise be stuck at its initial (possibly wrong)
    // size forever. Sending explicitly here, keyed off the real pid,
    // guarantees the remote pty/ssh channel is told the true current size.
    resizeTerm(this.pid, term.cols, term.rows)
  },

  handleError ({ message: errorMessage, from, srcId }: NonNullable<TerminalState['terminalError']>) {
    this.resumingMove = false
    this.setState({
      loading: false,
      terminalError: {
        message: errorMessage || 'Failed to create terminal session',
        from,
        srcId
      }
    })
  },

  handleEditBookmarkFromError () {
    const item = getSourceBookmark(this.state.terminalError, window.store)
    if (!item) {
      return
    }
    window.store.openBookmarkEdit(item)
  },

  initSocketEvents (this: Parameters<typeof installSocketSender>[0]) {
    installSocketSender(this)
  },

  setLocalCwdFollow (enabled?: boolean) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ action: 'follow-local-cwd', enabled }))
    }
  },

  trackSessionStatus (socket: TerminalSocket) {
    listenForSessionStatus(this, socket)
  },

  /**
   * Should this pane close now that its socket is gone?
   * Exit status is the authority for local ptys, where it describes the
   * process. An SSH server returns 0 for its own idle timeout too, so there
   * the submitted line has to explain the close as well - see
   * `session-end.ts`.
   * @returns {{ close: boolean, reason: string }}
   */
  sessionEndDecision () {
    return decideSessionEnd({
      exitStatus: this.sessionExit,
      isSsh: this.isSsh(),
      userTypeExit: this.isUserTypeExit()
    })
  },

  canReceiveBroadcast (termRef: BroadcastRef): termRef is BroadcastTarget['terminal'] {
    return (
      !!termRef.socket &&
      termRef.props?.tab.pane === paneMap.terminal
    )
  },

  getBroadcastTargets () {
    return captureBroadcastTargets(this, refs)
  },

  broadcastSocketData (data: StartupInput, targets?: readonly BroadcastTarget[]) {
    broadcastToTargets(data, targets === undefined ? this.getBroadcastTargets() : targets)
  },

  onerrorSocket (err: Event) {
    console.error('onerrorSocket', err)
  },

  oncloseSocket () {
    this.resumingMove = false
    if (this.onClose || this.props.tab.enableSsh === false) {
      return
    }
    // The stopped pane may stay open, but its process status is no longer live.
    this.oscTitleStopped = true
    this.onOscTitleChange?.cancel()
    window.store.updateTab(this.props.tab.id, { oscTitle: undefined })
    this.setStatus(
      statusMap.error
    )
    if (this.sessionEndDecision().close) {
      return this.props.delTab(this.props.tab.id)
    }
    this.setState({ sessionStopped: true, viewPaused: false, loading: false, reattaching: false })
    const { autoReconnectTerminal } = this.props.config
    // A session that ended waiting for an interactive prompt can not come back
    // by itself: the retry would ask for the code again and time out again,
    // forever, stacking dead prompts over the window (#4634).
    if (autoReconnectTerminal && !needsInteractiveInput(this.props.tab.id)) {
      this.scheduleAutoReconnect(3000)
    }
  },

  scheduleAutoReconnect (delay = 3000) {
    scheduleReconnect(this, delay)
  },

  handleCancelAutoReconnect () {
    cancelReconnect(this)
  },

  handleCancel () {
    const { id } = this.props.tab
    this.props.delTab(id)
  },

  /**
   * The two buttons on session-status-overlay. The shortcut versions in
   * shortcut-control.tsx act on the *active* tab; these act on this pane's own
   * tab, so a click can never hit a neighbour, and they go through the same
   * store calls (reloadTab captures the buffer for replay, closeTab removes the
   * tab) as the shortcuts.
   */
  handleReloadStoppedSession () {
    this.handleCancelAutoReconnect()
    this.props.reloadTab(this.props.tab)
  },

  handleCloseStoppedSession () {
    window.store.closeTab(this.props.tab.id)
  },

  /**
   * Manually triggered from the "exit gracefully" control in
   * session-control.jsx (serial tabs only). Writes the configured key
   * sequence (default \x01ky = Ctrl+A, k, y to kill a GNU screen window) to
   * the socket, waits a bit so the remote end (e.g. a Bluetooth console
   * adapter) can release cleanly, then closes the tab.
   */
  async exitGracefully () {
    const { tab } = this.props
    if (tab.type !== terminalSerialType) {
      return
    }
    if (!this.onClose && this.attachAddon?._sendData) {
      try {
        const data = expandCloseSequence(tab.closeSequence || '\\x01ky')
        if (data) {
          this.attachAddon._sendData(data)
        }
      } catch (err) {
        console.error('send close sequence failed', err)
      }
      const delay = Number(tab.closeSequenceDelay)
      await new Promise(resolve => setTimeout(resolve, Number.isFinite(delay) && delay >= 0 ? delay : 500))
    }
    this.props.delTab(tab.id)
  },

  getReloadState () {
    if (!shouldCaptureTerminalReloadState(this.props.tab, this.props.config)) {
      return undefined
    }
    let screen = ''
    try {
      screen = this.serializeAddon?.serialize({
        scrollback: this.term?.options.scrollback,
        excludeAltBuffer: true,
        excludeModes: true
      }) || ''
      // Full-screen programs use the alternate buffer. Replaying that buffer
      // as a terminal mode would trap the fresh shell in stale mouse/cursor
      // state, so preserve its visible text as a safe normal-buffer snapshot.
      const alternateScreen = getAlternateBufferSnapshot(this.term?.buffer.active)
      if (alternateScreen) {
        screen += `${screen ? '\r\n' : ''}${alternateScreen}`
      }
    } catch (e) {
      console.warn('Failed to serialize terminal before reload', e)
    }
    const cwd = this.cmdAddon?.getCwd() || this.props.tab._reloadState?.cwd || ''
    return createTerminalReloadState({ cwd, screen })
  },

  restoreReloadScreen (term: LiveTerminal) {
    const screen = this.props.tab._reloadState?.screen
    if (!screen) {
      return Promise.resolve()
    }
    return new Promise<void>(resolve => {
      term.write(screen, () => {
        // The framebuffer has been replayed; do not keep a potentially large
        // duplicate string on the live tab. A later reload serializes afresh.
        delete this.props.tab._reloadState!.screen
        resolve()
      })
    })
  }
} satisfies ThisType<TerminalHost>
