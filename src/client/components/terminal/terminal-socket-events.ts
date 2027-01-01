import { statusMap } from '../../common/constants/connection.ts'
import { focusTerminalUnlessSearching } from './terminal-render-recovery.mts'
import { isTerminalReport } from './terminal-reports.ts'

import type { Terminal } from '@xterm/xterm'
import type { StoreTab } from '../../store/init-state'
import type { TerminalSnapshot } from '../../types/tab-move'
import type { StartupInput } from '../../types/terminal-startup'
import type { SendResult, TerminalSocket } from '../../types/socket'
import type AttachAddonCustom from './attach-addon-custom'
import type { StartupQueue } from './startup-queue'
import type { ExitStatus } from './session-end'

type Send = (data: StartupInput) => SendResult

interface Sender {
  socket: { send: Send }
  attachAddon?: Pick<AttachAddonCustom, '_pendingWrite' | 'holdInterruptInput'> | null
  sendControl?: Send
  invalidateImagePaste?: (() => void) | null
  broadcastSocketData(data: StartupInput): void
}

interface StatusPane {
  socket?: TerminalSocket | null
  supportsLocalCwd?: boolean
  props: { sftpPathFollowSsh?: boolean }
  sessionExit?: ExitStatus | null
  setCwd(path: string): void
}

interface SocketPane<Term extends Terminal> extends StatusPane {
  term?: Term | null
  onClose?: boolean
  resumingMove?: boolean
  startupQueue: Pick<StartupQueue, 'runInitScript'>
  attachAddon?: Pick<AttachAddonCustom, 'restoreMoveInputState' | 'flushMoveReports'> | null
  triggerManager?: { engine: { resumeMove(state?: TerminalSnapshot['triggers']): void } } | null
  oncloseSocket(): void
  onerrorSocket(error: Event): void
  initSocketEvents(): void
  trackSessionStatus(socket: TerminalSocket): void
  setState(state: { reattaching: boolean }): void
  setState(state: { loading: boolean }, callback?: () => void): void
  setLocalCwdFollow(enabled?: boolean): void
  initAttachAddon(): Promise<void>
  setKeepalive(enabled: boolean): void
  setStatus(status: typeof statusMap.success): void
  isActiveTerminal(): boolean
  handleError(error: { message: string }): void
}

interface Options {
  desktop: boolean
  tab: Pick<StoreTab, 'keepaliveEnabled' | 'enableSsh'>
  moved?: boolean
  input?: TerminalSnapshot['input']
  triggers?: TerminalSnapshot['triggers']
  executable?: string
}

function isPassiveMouseMotion (data: StartupInput) {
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

export function installSocketSender (pane: Sender) {
  const originalSend = pane.socket.send
  // Serial control commands address a single device, even with broadcast
  // input enabled. Preserve the transport's own sender for that path.
  const send = originalSend.bind(pane.socket)
  pane.sendControl = send
  pane.socket.send = (data) => {
    // Only defer the local PTY write. Broadcast to the targets selected
    // at keydown, exactly once, even if focus changes before the prompt.
    if (!pane.attachAddon?.holdInterruptInput?.(data, send) &&
        send(data) === false) return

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

export function listenForSessionStatus (pane: StatusPane, socket: TerminalSocket) {
  socket.addEventListener('message', (ev) => {
    if (pane.socket !== socket || typeof ev.data !== 'string') {
      return
    }
    let msg: unknown
    try {
      msg = JSON.parse(ev.data)
    } catch (_e) {
      return
    }
    if (!msg || typeof msg !== 'object' || !('action' in msg)) return
    if (msg.action === 'local-cwd') {
      if (pane.supportsLocalCwd && pane.props.sftpPathFollowSsh &&
          'cwd' in msg && typeof msg.cwd === 'string' && msg.cwd.startsWith('/')) {
        pane.setCwd(msg.cwd)
      }
      return
    }
    if (msg.action !== 'session-exit') {
      return
    }
    // Local PTYs can report a signal number, SSH reports a name.
    const signal = 'signal' in msg ? msg.signal : null
    pane.sessionExit = {
      known: 'known' in msg && msg.known === true,
      code: 'code' in msg && typeof msg.code === 'number' ? msg.code : null,
      signal: typeof signal === 'number' || typeof signal === 'string' ? signal || null : null
    }
  })
}

// Bind transport and control handlers before xterm starts consuming output.
// The addon can load asynchronously, so recheck the socket before starting
// the queue or resuming a live session.
export function bindTerminalSocket<Term extends Terminal> (
  pane: SocketPane<Term>, term: Term, socket: TerminalSocket,
  { desktop, tab, moved, input, triggers, executable }: Options
) {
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
        if (input) pane.attachAddon?.restoreMoveInputState(input)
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
      pane.handleError({ message: e instanceof Error ? e.message : String(e) })
      socket.close()
    }
  }
}
