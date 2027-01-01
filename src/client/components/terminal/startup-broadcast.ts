import type { SessionSocket } from '../../types/socket'
import type { StartupInput, StartupAddon } from '../../types/terminal-startup'
import type { StartupInputGate } from './startup-input-gate'

interface BroadcastPane {
  socket: Pick<SessionSocket, 'readyState' | 'send'>
  sendingBatchInput?: boolean
  attachAddon?: StartupAddon | null
  startupQueue?: { inputGate?: StartupInputGate }
}

interface BroadcastSource {
  id: string
  sendingBatchInput?: boolean
  props: { broadcastInput?: boolean }
  isActiveTerminal(): boolean
  canReceiveBroadcast(terminal: unknown): terminal is BroadcastPane
}

export interface BroadcastTarget {
  terminal: BroadcastPane
  socket: BroadcastPane['socket']
  addon: BroadcastPane['attachAddon']
}

interface Registry {
  forEach(callback: (terminal: unknown, id: string) => void): void
}

/**
 * Deliver one broadcast keystroke to a target terminal, respecting that
 * terminal's startup-directory input hold.
 *
 * Broadcast input is the same keystroke as typing in the target tab, so it
 * must not run there before a restored `cd` either. The decision lives here
 * (instead of inline in the socket mixin) so it stays testable without the
 * app runtime. Authentication in the target passes through, exactly like the
 * target's own typing.
 *
 * @returns {boolean} true when the key was held instead of sent
 */
export function sendBroadcastToTarget (termRef: BroadcastPane, data: StartupInput) {
  // Focus changes belong to the original xterm, including during login.
  if (data === '\x1b[I' || data === '\x1b[O') return false
  const addon = termRef.attachAddon
  const queue = termRef.startupQueue
  const previous = termRef.sendingBatchInput
  // 广播接收端绝不能再次广播；认证状态和输入记账也复用本地键盘发送路径。
  termRef.sendingBatchInput = true
  try {
    if (typeof addon?._captureStartupInput === 'function') {
      if (addon._captureStartupInput(data, { fromTerminal: true })) return true
    } else if (queue?.inputGate?.isActive(addon) && queue.inputGate.capture(
      addon, data, addon?._passwordPromptDetected || addon?._isAuthPrompt?.(),
      { fromTerminal: true, suppressBroadcast: true }
    )) {
      return true
    }
    if (typeof addon?.sendToServer === 'function' && typeof addon?._sendData === 'function') {
      addon.sendToServer(data)
    } else {
      termRef.socket.send(data)
    }
    return false
  } finally {
    termRef.sendingBatchInput = previous
  }
}

// 捕获按键发生时的目标连接，避免切换 tab 或新建 tab 改变回放的收件范围。
export function captureBroadcastTargets (source: BroadcastSource, refs: Registry) {
  if (source.sendingBatchInput || !source.isActiveTerminal() || !source.props.broadcastInput) return []
  const targets: BroadcastTarget[] = []
  refs.forEach((terminal, id) => {
    if (id !== source.id && id.startsWith('term-') && source.canReceiveBroadcast(terminal)) {
      targets.push({ terminal, socket: terminal.socket, addon: terminal.attachAddon })
    }
  })
  return targets
}

export function broadcastToTargets (data: StartupInput, targets: readonly BroadcastTarget[]) {
  for (const target of targets) {
    const { terminal, socket, addon } = target
    if (terminal.socket !== socket || terminal.attachAddon !== addon || socket.readyState !== 1) continue
    sendBroadcastToTarget(terminal, data)
  }
}

export default sendBroadcastToTarget
