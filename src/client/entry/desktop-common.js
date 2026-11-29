import { DesktopRpcSocket } from './desktop-rpc-socket.js'

export function installDesktopCommon (win) {
  if (typeof win.api?.requestCommonChannel !== 'function') return
  const origin = win.location.origin
  let port
  let pendingPort
  let closeChannel
  let opening
  const prompts = new Map()
  // TerminalInteractive can mount after the first SSH host-key prompt. Keep
  // the peer stable across reopen and buffer unsolicited events until it mounts.
  const peer = new DesktopRpcSocket(msg => {
    if (msg.results) prompts.delete(msg.id)
    port.postMessage(msg)
  }, () => closeChannel?.(), true)

  win.addEventListener('message', event => {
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

  function open (token) {
    return new Promise((resolve, reject) => {
      const id = win.crypto.randomUUID()
      const timer = setTimeout(() => end('Common channel open timed out'), 10000)
      function end (reason) {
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
          port.onmessage = ({ data: frame }) => {
            if (frame.action === 'open') {
              clearTimeout(timer)
              peer.connected = true
              resolve(peer)
            } else if (frame.action === 'close') {
              end(frame.error)
            } else if (frame.action === 'message') {
              const msg = frame.data
              if (msg.action === 'session-interactive') prompts.set(msg.id, msg)
              if (msg.action === 'session-interactive-close') prompts.delete(msg.id)
              peer.receive(msg)
            }
          }
        }
      }
      try {
        win.api.requestCommonChannel(id, token)
      } catch (err) {
        end(err.message)
      }
    })
  }

  win.et.openCommonChannel = token => {
    if (peer.connected) return Promise.resolve(peer)
    if (!opening) opening = open(token).finally(() => { opening = null })
    return opening
  }
}
