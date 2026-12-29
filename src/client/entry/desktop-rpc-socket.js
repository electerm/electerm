// The backend pairs one-shot RPC responses by id and also pushes unsolicited
// messages (SSH prompts, tunnel status and file transfer progress).
export class DesktopRpcSocket extends EventTarget {
  constructor (send, close, bufferInitialEvents = false) {
    super()
    this.send = send
    this.close = close
    this.pending = new Map()
    this.initialEvents = bufferInitialEvents ? [] : null
    this.connected = false
  }

  s (message) {
    if (!this.connected) throw new Error('Connection closed')
    this.send(message)
  }

  once (resolve, id, reject) {
    if (!this.connected) {
      reject?.(new Error('Connection closed'))
      return
    }
    this.pending.set(id, { resolve, reject })
    return () => this.pending.delete(id)
  }

  addEventListener (type, listener, options) {
    super.addEventListener(type, listener, options)
    if (type === 'message' && this.initialEvents) {
      const buffered = this.initialEvents
      this.initialEvents = null
      for (const event of buffered) this.dispatchEvent(event)
    }
  }

  receive (message, text) {
    const request = this.pending.get(message.id)
    if (request) {
      this.pending.delete(message.id)
      request.resolve(message)
    }
    const event = new MessageEvent('message', { data: text ?? JSON.stringify(message) })
    if (message.action && this.initialEvents) this.initialEvents.push(event)
    else this.dispatchEvent(event)
  }

  disconnected (error) {
    this.connected = false
    if (this.initialEvents) this.initialEvents.length = 0
    const pending = Array.from(this.pending.values())
    this.pending.clear()
    for (const { reject } of pending) reject?.(error)
    this.onclose?.()
  }
}

export function openJsonSocket (socket) {
  const peer = new DesktopRpcSocket(data => socket.send(JSON.stringify(data)), () => socket.close())
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => {
      peer.connected = true
      resolve(peer)
    }, { once: true })
    socket.addEventListener('message', ({ data }) => {
      peer.receive(JSON.parse(data), data)
    })
    socket.addEventListener('error', () => {
      if (!peer.connected) reject(new Error('Unable to open session channel'))
    }, { once: true })
    socket.addEventListener('close', event => {
      const err = new Error(event.reason || 'Connection closed before the request completed')
      peer.disconnected(err)
      reject(err)
    }, { once: true })
  })
}
