import { DesktopRpcSocket, type RpcMessage } from './desktop-rpc-socket.ts'

type CommonFrame =
  | { action: 'open' }
  | { action: 'close', error?: string }
  | { action: 'message', data: RpcMessage }

export function installDesktopCommon (win: typeof window) {
  if (typeof win.api?.requestCommonChannel !== 'function') return
  const requestCommonChannel = win.api.requestCommonChannel.bind(win.api)
  const origin = win.location.origin
  let port: MessagePort | null = null
  let pendingPort: { id: string, accept(port: MessagePort): void } | null = null
  let closeChannel: ((reason?: string) => void) | null = null
  let opening: Promise<DesktopRpcSocket> | null = null
  const prompts = new Map<string, RpcMessage>()
  // TerminalInteractive can mount after the first SSH host-key prompt. Keep
  // the peer stable across reopen and buffer unsolicited events until it mounts.
  const peer = new DesktopRpcSocket(msg => {
    if (msg.results && msg.id !== undefined) prompts.delete(msg.id)
    port!.postMessage(msg)
  }, () => closeChannel?.(), true)

  win.addEventListener('message', (event: MessageEvent<{ type: string, requestId: string }>) => {
    if (event.source !== win || event.origin !== origin ||
        event.data?.type !== 'electerm-common-channel' || event.ports.length !== 1) return
    const [received] = event.ports
    if (pendingPort && event.data.requestId === pendingPort.id) {
      pendingPort.accept(received)
      pendingPort = null
    } else {
      received.close()
    }
  })

  function open (token: string) {
    return new Promise<DesktopRpcSocket>((resolve, reject) => {
      const id = win.crypto.randomUUID()
      const timer = setTimeout(() => end('Common channel open timed out'), 10000)
      function end (reason?: string) {
        if (closeChannel !== end) return
        closeChannel = null
        clearTimeout(timer)
        pendingPort = null
        port?.close()
        port = null
        const error = new Error(reason || 'Common channel closed')
        for (const { id, tabId } of prompts.values()) {
          peer.receive({ action: 'session-interactive-close', id, tabId })
        }
        prompts.clear()
        peer.disconnected(error)
        reject(error)
      }
      closeChannel = end
      pendingPort = {
        id,
        accept (received) {
          port = received
          port.addEventListener('close', () => end(), { once: true })
          port.onmessageerror = () => end('Invalid common channel message')
          port.onmessage = ({ data: frame }: MessageEvent<CommonFrame>) => {
            if (frame.action === 'open') {
              clearTimeout(timer)
              peer.connected = true
              resolve(peer)
            } else if (frame.action === 'close') {
              end(frame.error)
            } else if (frame.action === 'message') {
              const msg = frame.data
              if (msg.id !== undefined) {
                if (msg.action === 'session-interactive') prompts.set(msg.id, msg)
                if (msg.action === 'session-interactive-close') prompts.delete(msg.id)
              }
              peer.receive(msg)
            }
          }
        }
      }
      try {
        requestCommonChannel(id, token)
      } catch (err) {
        const message = err && typeof err === 'object' && 'message' in err ? err.message : undefined
        end(typeof message === 'string' ? message : undefined)
      }
    })
  }

  win.et.openCommonChannel = token => {
    if (peer.connected) return Promise.resolve(peer)
    if (!opening) opening = open(token).finally(() => { opening = null })
    return opening
  }
}
