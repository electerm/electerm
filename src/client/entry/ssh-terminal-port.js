// The main process transfers a DOM MessagePort to the isolated preload. Its
// window message transfers ownership into this world; contextBridge cannot
// carry the port itself. Only the one window/origin and pending nonce match.
export function installSshTerminalPort (win) {
  if (typeof win.api?.requestTerminalPort !== 'function') return
  const waiting = new Map()
  const origin = win.location.origin
  win.addEventListener('message', event => {
    if (event.source !== win || event.origin !== origin ||
        event.data?.type !== 'electerm-terminal-port' || event.ports.length !== 1) return
    const request = waiting.get(event.data.requestId)
    const [port] = event.ports
    if (request) {
      waiting.delete(event.data.requestId)
      request(port)
    } else {
      // The tab closed or the attach timed out before delivery.
      port.postMessage({ type: 'close' })
      port.close()
    }
  })

  win.et.openSshTerminalSocket = (pid, attachToken) => new TerminalPortSocket((accept, reject) => {
    const requestId = win.crypto.randomUUID()
    waiting.set(requestId, accept)
    Promise.resolve().then(() => win.api.requestTerminalPort(pid, attachToken, requestId)).catch(error => {
      if (waiting.delete(requestId)) reject(error)
    })
    return () => waiting.delete(requestId)
  })
}

const attachTimeout = 10000

class TerminalPortSocket extends EventTarget {
  readyState = WebSocket.CONNECTING
  binaryType = 'arraybuffer'
  port = null
  attached = false
  lastRetry = -Infinity

  constructor (requestPort) {
    super()
    this.requestPort = requestPort
    for (const type of ['open', 'message', 'close', 'error']) {
      this.addEventListener(type, event => this['on' + type]?.(event))
    }
    this.attach()
  }

  attach () {
    this.timer = setTimeout(() => this.finish(true), attachTimeout)
    this.cancelRequest = this.requestPort(port => {
      this.port = port
      if (this.readyState === WebSocket.CLOSING) {
        this.closePort()
        return this.finish(false)
      }
      port.onmessage = event => this.receive(event.data)
      port.onmessageerror = () => this.finish(true)
      port.addEventListener('close', () => {
        if (this.port !== port) return
        port.onmessage = port.onmessageerror = null
        this.port = null
        this.attached = false
        clearTimeout(this.timer)
        // Retry the same worker once per interruption, only after a working
        // attachment. Repeated losses during recovery fall through to the
        // terminal's normal disconnect UI and its configured reload policy.
        if (this.readyState === WebSocket.OPEN && Date.now() - this.lastRetry >= attachTimeout) {
          this.lastRetry = Date.now()
          this.attach()
          this.dispatchEvent(new Event('reattaching'))
        } else {
          this.finish(true)
        }
      }, { once: true })
      port.postMessage({ type: 'open' })
    }, () => this.finish(true))
  }

  receive (message) {
    if (message.type === 'open' && !this.attached) {
      clearTimeout(this.timer)
      this.attached = true
      const first = this.readyState === WebSocket.CONNECTING
      this.readyState = WebSocket.OPEN
      this.dispatchEvent(new Event(first ? 'open' : 'reattached'))
    } else if (message.type === 'close') {
      this.finish(false)
    } else if (message.type === 'data' && this.attached) {
      const bytes = message.data
      const data = ArrayBuffer.isView(bytes)
        ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        : bytes
      this.dispatchEvent(new MessageEvent('message', { data }))
    }
  }

  send (data) {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new DOMException('Terminal is connecting', 'InvalidStateError')
    }
    // Input typed while detached must never run later against a different
    // prompt. Returning false also keeps it out of the terminal broadcast.
    if (!this.attached || this.readyState !== WebSocket.OPEN) return false
    this.port.postMessage({ type: 'data', data })
  }

  closePort () {
    this.port?.postMessage({ type: 'close' })
  }

  close () {
    if (this.readyState >= WebSocket.CLOSING) return
    this.readyState = WebSocket.CLOSING
    // A port still in transit must receive the explicit close as soon as it
    // arrives. Otherwise the worker holds an intentionally closed tab open.
    if (this.port) {
      this.closePort()
      this.finish(false)
    }
  }

  finish (failed) {
    if (this.readyState === WebSocket.CLOSED) return
    this.readyState = WebSocket.CLOSED
    this.attached = false
    clearTimeout(this.timer)
    this.cancelRequest?.()
    if (this.port) {
      this.port.onmessage = this.port.onmessageerror = null
      this.port.close()
      this.port = null
    }
    if (failed) this.dispatchEvent(new Event('error'))
    this.dispatchEvent(new globalThis.CloseEvent('close', { code: failed ? 1006 : 1000, wasClean: !failed }))
  }
}
