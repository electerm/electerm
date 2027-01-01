import { statusMap } from '../../common/constants/connection.ts'
import { focusTerminalUnlessSearching } from './terminal-render-recovery.mjs'
import { isTerminalReport } from './terminal-reports.js'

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

export function installSocketSender (pane) {
  const originalSend = pane.socket.send
  // Serial control commands address a single device, even with broadcast
  // input enabled. Preserve the transport's own sender for that path.
  pane.sendControl = originalSend.bind(pane.socket)
  pane.socket.send = (data) => {
    // Only defer the local PTY write. Broadcast to the targets selected
    // at keydown, exactly once, even if focus changes before the prompt.
    if (!pane.attachAddon?.holdInterruptInput?.(data, pane.sendControl) &&
        originalSend.call(pane.socket, data) === false) return

    // Keyboard input, quick commands and broadcast writes can all change
    // the line while SFTP is busy. Focus and cursor reports do not.
    if (pane.invalidateImagePaste && data.length !== 0 && !isTerminalReport(data) && !isPassiveMouseMotion(data)) {
      pane.invalidateImagePaste()
    }

    // Query replies belong only to the terminal parsing the query. Outside
    // a write, a modified F3 can have the same bytes as a cursor report.
    if (pane.attachAddon?._pendingWrite && isTerminalReport(data)) return
    pane.broadcastSocketData(data)
  }
}

export function listenForSessionStatus (pane, socket) {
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
      if (pane.socket === socket && pane.supportsLocalCwd && pane.props.sftpPathFollowSsh &&
          typeof msg.cwd === 'string' && msg.cwd.startsWith('/')) {
        pane.setCwd(msg.cwd)
      }
      return
    }
    if (!msg || msg.action !== 'session-exit') {
      return
    }
    pane.sessionExit = {
      known: msg.known === true,
      code: typeof msg.code === 'number' ? msg.code : null,
      signal: msg.signal || null
    }
  })
}

// Bind transport and control handlers before xterm starts consuming output.
// The addon can load asynchronously, so recheck the socket before starting
// the queue or resuming a live session.
export function bindTerminalSocket (pane, term, socket, { desktop, tab, moved, input, triggers, executable }) {
  socket.onclose = pane.oncloseSocket
  socket.onerror = pane.onerrorSocket
  pane.socket = socket
  pane.initSocketEvents()
  pane.trackSessionStatus(socket)
  pane.term = term
  if (desktop) {
    socket.addEventListener('reattaching', () => pane.setState({ reattaching: true }))
    socket.addEventListener('reattached', () => {
      pane.setState({ reattaching: false })
      pane.attachAddon?.flushMoveReports()
      pane.triggerManager?.engine.resumeMove()
      if (pane.supportsLocalCwd) pane.setLocalCwdFollow(pane.props.sftpPathFollowSsh)
    })
  }
  socket.onopen = async () => {
    // attach addon is a dynamic import too — report a failed chunk fetch
    // instead of leaving an unhandled rejection behind
    try {
      await pane.initAttachAddon()
      if (pane.onClose || pane.socket !== socket || socket.readyState !== WebSocket.OPEN) return
      if (pane.supportsLocalCwd && pane.props.sftpPathFollowSsh) pane.setLocalCwdFollow(true)
      if (moved) {
        pane.attachAddon.restoreMoveInputState(input)
        pane.triggerManager?.engine.resumeMove(triggers)
        if (tab.keepaliveEnabled) pane.setKeepalive(true)
        pane.resumingMove = false
      } else {
        pane.startupQueue.runInitScript(executable)
      }
      if (tab.enableSsh !== false) {
        pane.setStatus(statusMap.success)
        // First focus follows the React commit that enables xterm input.
        pane.setState({ loading: false }, () => {
          // A settings field may have taken focus while the connection opened.
          if (!window.store.showModal && pane.isActiveTerminal() && socket.readyState === WebSocket.OPEN) {
            focusTerminalUnlessSearching(term)
          }
        })
      }
    } catch (e) {
      console.error(e)
      pane.handleError({ message: e.message })
      socket.close()
    }
  }
}
