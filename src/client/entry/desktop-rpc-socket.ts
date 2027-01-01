import type { CommonSocket, Reply, SessionSocket, SocketError } from '../types/socket'

export interface RpcMessage {
  id?: string
  action?: string
  tabId?: string
  data?: unknown
  error?: string | SocketError
  results?: unknown
}

interface Pending {
  resolve(reply: unknown): void
  reject?: (error: Error) => void
}

// The backend pairs one-shot RPC responses by id and also pushes unsolicited
// messages (SSH prompts, tunnel status and file transfer progress).
export class DesktopRpcSocket<Failure = string | SocketError> extends EventTarget implements CommonSocket<Failure> {
  declare send: (message: RpcMessage) => void
  declare close: () => void
  declare onclose?: () => void
  declare initialEvents: MessageEvent<string>[] | null
  declare removeEventListener: CommonSocket['removeEventListener'] & EventTarget['removeEventListener']
  pending = new Map<string, Pending>()
  connected = false

  constructor (send: (message: RpcMessage) => void, close: () => void, bufferInitialEvents = false) {
    super()
    this.send = send
    this.close = close
    this.initialEvents = bufferInitialEvents ? [] : null
  }

  s (message: object) {
    if (!this.connected) throw new Error('Connection closed')
    this.send(message)
  }

  once<T> (resolve: (reply: Reply<T, Failure>) => void, id: string, reject?: (error: Error) => void) {
    if (!this.connected) {
      reject?.(new Error('Connection closed'))
      return
    }
    this.pending.set(id, { resolve, reject })
    return () => this.pending.delete(id)
  }

  addEventListener (
    type: string,
    listener: ((event: MessageEvent<string>) => void) | globalThis.EventListenerObject | null,
    options?: boolean | globalThis.AddEventListenerOptions
  ) {
    super.addEventListener(type, listener as globalThis.EventListenerOrEventListenerObject | null, options)
    if (type === 'message' && this.initialEvents) {
      const buffered = this.initialEvents
      this.initialEvents = null
      for (const event of buffered) this.dispatchEvent(event)
    }
  }

  receive (message: RpcMessage, text?: string) {
    if (message.id !== undefined) {
      const request = this.pending.get(message.id)
      if (request) {
        this.pending.delete(message.id)
        request.resolve(message)
      }
    }
    const event = new MessageEvent('message', { data: text ?? JSON.stringify(message) })
    if (message.action && this.initialEvents) this.initialEvents.push(event)
    else this.dispatchEvent(event)
  }

  disconnected (error: Error) {
    this.connected = false
    if (this.initialEvents) this.initialEvents.length = 0
    const pending = Array.from(this.pending.values())
    this.pending.clear()
    for (const { reject } of pending) reject?.(error)
    this.onclose?.()
  }
}

export function openJsonSocket (socket: SessionSocket) {
  const peer = new DesktopRpcSocket<SocketError>(data => socket.send(JSON.stringify(data)), () => socket.close())
  return new Promise<typeof peer>((resolve, reject) => {
    socket.addEventListener('open', () => {
      peer.connected = true
      resolve(peer)
    }, { once: true })
    socket.addEventListener('message', ({ data }: MessageEvent<string>) => {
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
