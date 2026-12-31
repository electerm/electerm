import { pick } from 'lodash-es'
import clone from '../../../common/to-simple-obj.js'
import deepCopy from 'json-deep-copy'
import {
  statusMap,
  typeMap,
  isWin,
  isMac,
  terminalSerialType,
  paneMap
} from '../../../common/constants.js'
import getProxy from '../../../common/get-proxy.js'
import { credentialsFromProvider, connectedToProvider } from '../../../common/credential-provider.jsx'
import { credentialOptions } from '../../../common/credential-provider-utils.js'
import { refs, sharedSshRequests, pendingTabMoves } from '../../common/ref.js'
import { createTerm, resizeTerm } from '../terminal-apis.js'
import { ZmodemClient } from '../zmodem-client.js'
import { TrzszClient } from '../trzsz-client.js'
import { XmodemClient } from '../xmodem-client.js'
import { loadAttachAddon, loadWebLinksAddon } from '../xterm-loader.js'
import { isTerminalReport } from '../attach-addon-custom.js'
import { openTerminalSocket, ownSession, releaseSession } from '../terminal-transport.js'
import { focusTerminalUnlessSearching } from '../terminal-render-recovery.mjs'
import { KeywordHighlighterAddon } from '../highlight-addon.js'
import {
  createTerminalReloadState,
  getAlternateBufferSnapshot,
  shouldCaptureTerminalReloadState
} from '../ssh-reload-state.js'
import { serializeForMove, restoreMovedScreen } from '../terminal-move.js'
import { getStartupDirectory } from '../startup-directory.js'
import { captureBroadcastTargets, broadcastToTargets } from '../startup-broadcast.js'
import {
  needsInteractiveInput,
  clearNeedsInteractiveInput
} from '../interactive-prompt-state.js'
import { decideSessionEnd } from '../session-end.js'
import { openBookmarkSession } from '../../../common/bookmark-password.js'
import getSourceBookmark from '../../../common/get-source-bookmark.js'
import { serialEncoding } from '../../bookmark-form/common/encodes.js'

function isPassiveMouseMotion (data) {
  // Motion without buttons is 35 plus Shift, Alt or Ctrl. The default
  // binary encoding adds 32 to each byte, SGR sends decimal parameters.
  if (data instanceof Uint8Array) {
    return data.length === 6 && data[0] === 27 && data[1] === 91 && data[2] === 77 &&
      ((data[3] - 32) & ~28) === 35
  }
  if (typeof data !== 'string' || !data.startsWith('\x1b[<')) return false
  const match = /^(\d+);\d+;\d+M$/.exec(data.slice(3))
  return match && (Number(match[1]) & ~28) === 35
}

// Expands \n \t \r \\ and \xHH hex byte escapes, used to let users type
// control bytes (e.g. \x01 = Ctrl+A) in the serial "closeSequence" field.
function expandCloseSequence (text) {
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
  buildWsUrl (port) {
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

  getMoveSnapshot () {
    // The same shell (including a full-screen application) will continue
    // writing, so preserve both buffers and modes, irrespective of reload prefs.
    return {
      ...serializeForMove(this.term, this.serializeAddon),
      preferences: this.props.getMovePreferences(),
      zoom: this.state.fontSizeChanged ? this.term.options.fontSize : null,
      files: pick(refs.get('sftp-' + this.props.tab.id)?.state, ['localPath', 'remotePath']),
      initialCwd: this.initialCwd,
      localShell: this.localShell,
      encode: this.encode,
      input: this.attachAddon && {
        ...this.attachAddon.getMoveInputState(),
        feedAt: window.store.tabActivity.get(this.props.tab.id)?.at,
        nextFeedAt: this.nextFeedAt,
        exitAt: this.isUserTypeExit() ? this.userTypeExitAt : 0
      },
      triggers: this.triggerManager?.engine.getMoveState(),
      highlights: this.keywordAddon?.getMoveState(),
      tracker: pick(this.cmdAddon, ['cwd', 'shellIntegrationActive', 'powerShellVersion']),
      startup: pick(this.startupQueue, ['shellInjected', 'shellType']),
      logging: pick(this.state, ['saveTerminalLogToFile', 'addTimeStampToTermLog', 'logPath', 'logFileName', 'recording', 'recordingFilePath'])
    }
  },

  cancelTabMove () {
    const move = pendingTabMoves.get(this.props.tab)
    if (!move) return
    pendingTabMoves.delete(this.props.tab)
    window.pre.runGlobalAsync('claimTab', move.ticket, false).catch(window.store.onError)
    return true
  },

  async resumeTabMove (term, { ticket, snapshot }) {
    const { tab } = this.props
    if (tab.enableSsh !== false) await loadAttachAddon()
    if (this.onClose) return
    if (snapshot.zoom) this.zoom(snapshot.zoom - term.options.fontSize)
    // Restore at the original dimensions before fitting the new pane.
    await restoreMovedScreen(term, snapshot)
    if (this.onClose) return
    // The widget may have started in a different window. Its next poll can
    // reach this document as soon as the main process accepts the claim.
    if (snapshot.backgroundTasks?.length) window.store.initMcpHandler()
    const endpoint = await window.pre.runGlobalAsync('claimTab', ticket, true)
    pendingTabMoves.delete(tab)
    if (!endpoint) {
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
    Object.assign(this.cmdAddon, snapshot.tracker)
    Object.assign(this.startupQueue, snapshot.startup)
    this.setState(snapshot.logging)
    if (snapshot.tracker.cwd) this.setCwd(snapshot.tracker.cwd)
    const { input, triggers, highlights } = snapshot
    if (input) this.restoreOutputActivity(input)
    return this.attachSession(term, endpoint, tab, { moved: true, input, triggers, highlights })
  },

  async remoteInit (term = this.term) {
    if (this.onClose) return
    this.oscTitleStopped = false
    this.setState({
      loading: true,
      terminalError: null,
      sessionStopped: false
    })
    const move = pendingTabMoves.get(this.props.tab)
    if (move) return this.resumeTabMove(term, move)
    const { cols, rows } = term
    const { config } = this.props
    const { logName } = this.props
    const tab = window.store.applyProfileToTabs(deepCopy(this.props.tab || {}))
    const {
      srcId, from = 'bookmarks',
      type,
      term: terminalType,
      id
    } = tab
    const termType = type
    const extra = this.props.sessionOptions
    // A fresh attempt: any "needs input" mark belongs to the previous one.
    clearNeedsInteractiveInput(id)
    // Determine if this is a local terminal (no host)
    const isLocalType = !tab.host
    // Build exec settings: only for local type, prefer tab settings over config
    let execOpts = {}
    let execPropName = 'execLinux'
    if (isWin) {
      execPropName = 'execWindows'
    } else if (isMac) {
      execPropName = 'execMac'
    }
    if (isLocalType) {
      // Check flat properties on tab first (bookmark data), then fall back to config
      if (tab[execPropName]) {
        // Use bookmark's exec setting directly
        execOpts = {
          [execPropName]: tab[execPropName],
          [`${execPropName}Args`]: tab[`${execPropName}Args`] || []
        }
      } else if (config[execPropName]) {
        // Use global config exec settings
        execOpts = {
          [execPropName]: config[execPropName],
          [`${execPropName}Args`]: config[`${execPropName}Args`] || []
        }
      }
    }
    const keepaliveInterval = tab.keepaliveInterval || config.keepaliveInterval
    // Remember which executable this session actually spawned (profile- and
    // bookmark-applied). `cd()` in term-attach needs the same answer to pick
    // CMD vs PowerShell syntax; the global setting alone is not enough.
    this.localShell = execOpts[execPropName] || ''
    const opts = clone({
      cols,
      rows,
      term: terminalType || config.terminalType,
      saveTerminalLogToFile: config.saveTerminalLogToFile,
      ...tab,
      ...extra,
      ...execOpts,
      logName,
      sessionLogPath: this.state.logPath,
      ...pick(config, [
        'addTimeStampToTermLog',
        'keepaliveCountMax',
        'keyword2FA',
        'debug'
      ]),
      keepaliveInterval,
      tabId: id,
      uid: id,
      srcTabId: tab.id,
      termType,
      readyTimeout: config.sshReadyTimeout,
      proxy: getProxy(tab, config),
      type: tab.host
        ? typeMap.remote
        : typeMap.local
    })
    // Renderer-only state can contain a large serialized screen and must not
    // cross the process boundary as part of the SSH connection options.
    delete opts._reloadState
    delete opts.runScripts
    if (termType === terminalSerialType) {
      opts.encode = serialEncoding(this.props.tab.encode)
    }
    if (isLocalType) {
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
    const source = sharedSshRequests.get(liveTab)
    sharedSshRequests.delete(liveTab)
    this.sshShareToken = null
    // Only the explicit tab menu action can request a shared connection.
    delete opts.shareFrom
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
    // Guard: component was unmounted while createTerm was pending.
    // The child process is already running; connect briefly to trigger its cleanup.
    if (this.onClose) {
      if (r?.attachToken) {
        releaseSession(r)
      } else if (r?.port) {
        try {
          const tmpSock = openTerminalSocket(r, window.et, port => this.buildWsUrl(port))
          tmpSock.onopen = () => tmpSock.close()
        } catch (_e) {}
      }
      return
    }
    if (typeof r === 'string' && r.includes('fail')) {
      return this.promote()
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
    return this.attachSession(term, r, tab, { executable: opts[execPropName] })
  },

  async attachSession (term, r, tab, { moved, input, triggers, highlights, executable }) {
    const { id, displayRaw } = tab
    const desktop = !!window.et.openSessionSocket
    this.supportsLocalCwd = r.supportsLocalCwd === true
    // Older servers support background cwd following but not the one-shot
    // startup query. Never send an unknown control frame into their PTY.
    this.supportsStartupCwd = r.supportsStartupCwd === true
    this.port = r.port
    this.sessionEndpoint = r
    this.sshShareToken = r.shareToken
    refs.get('sftp-' + id)?.initData(id, r.port, r)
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
    if (input?.pending) this.typedLine.trusted = false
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
    socket.onclose = this.oncloseSocket
    socket.onerror = this.onerrorSocket
    this.socket = socket
    this.initSocketEvents()
    this.trackSessionStatus(socket)
    this.term = term
    if (desktop) {
      socket.addEventListener('reattaching', () => this.setState({ reattaching: true }))
      socket.addEventListener('reattached', () => {
        this.setState({ reattaching: false })
        this.attachAddon?.flushMoveReports()
        this.triggerManager?.engine.resumeMove()
        if (this.supportsLocalCwd) this.setLocalCwdFollow(this.props.sftpPathFollowSsh)
      })
    }
    socket.onopen = async () => {
      // attach addon is a dynamic import too — report a failed chunk fetch
      // instead of leaving an unhandled rejection behind
      try {
        await this.initAttachAddon()
        if (this.onClose || this.socket !== socket || socket.readyState !== WebSocket.OPEN) return
        if (this.supportsLocalCwd && this.props.sftpPathFollowSsh) this.setLocalCwdFollow(true)
        if (moved) {
          this.attachAddon.restoreMoveInputState(input)
          this.triggerManager?.engine.resumeMove(triggers)
          if (tab.keepaliveEnabled) this.setKeepalive(true)
          this.resumingMove = false
        } else {
          this.startupQueue.runInitScript(executable)
        }
        if (tab.enableSsh !== false) {
          this.setStatus(statusMap.success)
          // First focus follows the React commit that enables xterm input.
          this.setState({ loading: false }, () => {
            // A settings field may have taken focus while the connection opened.
            if (!window.store.showModal && this.isActiveTerminal() && socket.readyState === WebSocket.OPEN) {
              focusTerminalUnlessSearching(term)
            }
          })
        }
      } catch (e) {
        console.error(e)
        this.handleError({ message: e.message })
        socket.close()
      }
    }
    // term.onRrefresh(this.onRefresh)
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
      this.fitAddon.fit()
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

  handleError ({ message: errorMessage, from, srcId }) {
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

  initSocketEvents () {
    const originalSend = this.socket.send
    // Serial control commands address a single device, even with broadcast
    // input enabled. Preserve the transport's own sender for that path.
    this.sendControl = originalSend.bind(this.socket)
    this.socket.send = (data) => {
      // Only defer the local PTY write. Broadcast to the targets selected
      // at keydown, exactly once, even if focus changes before the prompt.
      if (!this.attachAddon?.holdInterruptInput?.(data, this.sendControl) &&
          originalSend.call(this.socket, data) === false) return

      // Keyboard input, quick commands and broadcast writes can all change
      // the line while SFTP is busy. Focus and cursor reports do not.
      if (this.invalidateImagePaste && data.length !== 0 && !isTerminalReport(data) && !isPassiveMouseMotion(data)) {
        this.invalidateImagePaste()
      }

      // Query replies belong only to the terminal parsing the query. Outside
      // a write, a modified F3 can have the same bytes as a cursor report.
      if (this.attachAddon?._pendingWrite && isTerminalReport(data)) return
      this.broadcastSocketData(data)
    }
  },

  setLocalCwdFollow (enabled) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ action: 'follow-local-cwd', enabled }))
    }
  },

  trackSessionStatus (socket) {
    socket.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') {
        return
      }
      let msg
      try {
        msg = JSON.parse(ev.data)
      } catch (_e) {
        return
      }
      if (msg?.action === 'local-cwd') {
        if (this.socket === socket && this.supportsLocalCwd && this.props.sftpPathFollowSsh &&
            typeof msg.cwd === 'string' && msg.cwd.startsWith('/')) {
          this.setCwd(msg.cwd)
        }
        return
      }
      if (!msg || msg.action !== 'session-exit') {
        return
      }
      this.sessionExit = {
        known: msg.known === true,
        code: typeof msg.code === 'number' ? msg.code : null,
        signal: msg.signal || null
      }
    })
  },

  /**
   * Should this pane close now that its socket is gone?
   * Exit status is the authority for local ptys, where it describes the
   * process. An SSH server returns 0 for its own idle timeout too, so there
   * the submitted line has to explain the close as well - see
   * `session-end.js`.
   * @returns {{ close: boolean, reason: string }}
   */
  sessionEndDecision () {
    return decideSessionEnd({
      exitStatus: this.sessionExit,
      isSsh: this.isSsh(),
      userTypeExit: this.isUserTypeExit()
    })
  },

  canReceiveBroadcast (termRef) {
    return (
      termRef.socket &&
      termRef.props?.tab.pane === paneMap.terminal
    )
  },

  getBroadcastTargets () {
    return captureBroadcastTargets(this, window.refs)
  },

  broadcastSocketData (data, targets = this.getBroadcastTargets()) {
    broadcastToTargets(data, targets)
  },

  onerrorSocket (err) {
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
    clearTimeout(this.timers.reconnectTimer)
    clearInterval(this.timers.reconnectCountdown)
    const seconds = Math.round(delay / 1000)
    this.setState({ reconnectCountdown: seconds })
    let remaining = seconds
    this.timers.reconnectCountdown = setInterval(() => {
      remaining -= 1
      if (remaining <= 0) {
        clearInterval(this.timers.reconnectCountdown)
        this.timers.reconnectCountdown = null
      }
      this.setState({ reconnectCountdown: remaining <= 0 ? null : remaining })
    }, 1000)
    this.timers.reconnectTimer = setTimeout(() => {
      clearInterval(this.timers.reconnectCountdown)
      this.timers.reconnectCountdown = null
      this.setState({ reconnectCountdown: null })
      if (
        this.onClose ||
        !this.props.config.autoReconnectTerminal ||
        // re-checked here: the prompt may have been taken back while the
        // countdown was running, and its message races the socket close
        needsInteractiveInput(this.props.tab.id)
      ) {
        return
      }
      const reconnectCount = (this.props.tab.autoReConnect || 0) + 1
      this.props.reloadTab({ ...this.props.tab, autoReConnect: reconnectCount })
    }, delay)
  },

  handleCancelAutoReconnect () {
    clearTimeout(this.timers.reconnectTimer)
    clearInterval(this.timers.reconnectCountdown)
    this.timers.reconnectTimer = null
    this.timers.reconnectCountdown = null
    this.setState({ reconnectCountdown: null })
  },

  handleCancel () {
    const { id } = this.props.tab
    this.props.delTab(id)
  },

  /**
   * The two buttons on session-status-overlay. The shortcut versions in
   * shortcut-control.jsx act on the *active* tab; these act on this pane's own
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

  restoreReloadScreen (term) {
    const screen = this.props.tab._reloadState?.screen
    if (!screen) {
      return Promise.resolve()
    }
    return new Promise(resolve => {
      term.write(screen, () => {
        // The framebuffer has been replayed; do not keep a potentially large
        // duplicate string on the live tab. A later reload serializes afresh.
        delete this.props.tab._reloadState.screen
        resolve()
      })
    })
  }
}
