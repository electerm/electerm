import type { TerminalHost, TerminalProps } from './index'
import type { ITerminalOptions } from '@xterm/xterm'
import message from '../../common/message'
import ExternalLink from '../../common/external-link.tsx'
import { isWin, rendererTypes } from '../../../common/constants.ts'
import {
  getWebglCircuitSnapshot,
  resetWebglCircuit
} from '../terminal-webgl-circuit-breaker.mts'

// These settings are pushed into the live xterm instance on configuration changes.
const terminalConfigProps = [
  { name: 'scrollOnEraseInDisplay', type: 'glob' },
  { name: 'rightClickSelectsWord', type: 'glob' },
  { name: 'mouseEventsRequireAlt', type: 'glob' },
  { name: 'fontSize', type: 'glob_local' },
  { name: 'fontFamily', type: 'glob_local' }
] as const

type Setting = typeof terminalConfigProps[number]
type Settings = Pick<ITerminalOptions, Setting['name']>

function setOption<K extends keyof Settings> (options: Settings, name: K, value: Settings[K]) {
  options[name] = value
}

/**
 * Reacting to config changes that cannot be handled by a re-render: they need
 * the live xterm instance (font/renderer) or the shell integration sequence.
 */
export const configMixin = {
  getValue<K extends keyof Settings> (props: { config: Settings, tab: Settings }, type: Setting['type'], name: K): Settings[K] {
    return type === 'glob'
      ? props.config[name]
      : props.tab[name] || props.config[name]
  },

  checkConfigChange (prevProps: TerminalProps, props: TerminalProps): void {
    if (prevProps.config.keywords !== props.config.keywords) {
      this.keywordAddon?.setKeywords(props.config.keywords)
    }
    for (const { name, type } of terminalConfigProps) {
      const prev = this.getValue(prevProps, type, name)
      const curr = this.getValue(props, type, name)
      if (this.term && prev !== curr) {
        setOption(this.term.options, name, curr)
        if (['fontFamily', 'fontSize'].includes(name)) {
          this.onResize()
        }
        if (name === 'fontSize') {
          this.originalFontSize = typeof curr === 'number' ? curr : undefined
          this.setState({ fontSizeChanged: false })
        }
      }
    }

    if (this.term && prevProps.config.terminalWordSeparator !== props.config.terminalWordSeparator) {
      this.term.options.wordSeparator = props.config.terminalWordSeparator
      if (this.pausedTerm) {
        this.pausedTerm.options.wordSeparator = this.term.options.wordSeparator
      }
    }

    // Handle renderer type changes (dom <-> webGL) by letting the lifecycle
    // controller pick the new renderer, then refreshing the theme so the
    // background color matches the renderer actually in use.
    // WebGL -> DOM never resets anything; DOM -> WebGL is the only runtime
    // reset of the page-level circuit breaker and of this terminal's
    // activation-failure flag (the two are reset together, nowhere else).
    const prevRendererType = prevProps.config.rendererType
    const nextRendererType = props.config.rendererType
    if (
      prevRendererType !== nextRendererType &&
      this.term
    ) {
      if (
        prevRendererType === rendererTypes.dom &&
        nextRendererType === rendererTypes.webGL
      ) {
        // The flag must be cleared first: resetWebglCircuit() broadcasts
        // synchronously, so this terminal's own subscription re-enters
        // reconcileRenderer at that instant. While the flag is still true that
        // re-entry reads a target which is about to be overruled and runs a
        // pointless deactivate.
        this.webglActivationFailed = false
        resetWebglCircuit()
      }
      this.webglCircuitState = getWebglCircuitSnapshot().state
      this.reconcileRenderer('renderer type change')
        .then(() => this.applyTerminalTheme())
        .catch(e => console.error('renderer type change failed', e))
    }

    // Check for shell integration related config changes
    const prevShowSuggestions = prevProps.config.showCmdSuggestions
    const currShowSuggestions = props.config.showCmdSuggestions
    const prevSftpFollow = prevProps.sftpPathFollowSsh
    const currSftpFollow = props.sftpPathFollowSsh
    const prevRestoreTerminal = prevProps.config.restoreTerminalSessionOnReload
    const currRestoreTerminal = props.config.restoreTerminalSessionOnReload

    if (this.supportsLocalCwd && prevSftpFollow !== currSftpFollow) {
      this.setLocalCwdFollow(currSftpFollow)
    }
    const followWithShellHook = currSftpFollow && !this.supportsLocalCwd
    if (prevShowSuggestions && !currShowSuggestions) {
      this._openSuggestionsDebounced?.cancel()
      this.closeSuggestions()
    }
    if (
      (!prevShowSuggestions && currShowSuggestions) ||
      (!prevSftpFollow && followWithShellHook) ||
      (!prevRestoreTerminal && currRestoreTerminal)
    ) {
      // Config was toggled to true, try to inject shell integration if not already done
      if (this.startupQueue.canInjectShellIntegration() && !this.startupQueue.shellInjected) {
        this.startupQueue.enqueueShellIntegration(followWithShellHook)
      } else if (this.startupQueue.shellInjected && followWithShellHook) {
        this.getCwd()
      }
    }
    if (
      !prevSftpFollow &&
      currSftpFollow &&
      this.isLocal() &&
      isWin &&
      !this.startupQueue.canInjectShellIntegration()
    ) {
      return this.warnSftpFollowUnsupported()
    }
  },

  warnSftpFollowUnsupported () {
    message.warning(
      <span>
        Fish shell/windows shell is not supported for SFTP follow SSH path feature. See: <ExternalLink to='https://github.com/electerm/electerm/wiki/Warning-about-sftp-follow-ssh-path-function'>wiki</ExternalLink>
      </span>
      , 7)
  }
} satisfies ThisType<TerminalHost>
