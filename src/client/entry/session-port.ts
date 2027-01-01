import { openJsonSocket } from './desktop-rpc-socket.ts'
import type { SessionChannel } from '../types/platform'
import type { DesktopSession, GraphicsRoute, GraphicsSize, GraphicsTarget, SendResult, SessionSocket, TerminalSocket } from '../types/socket'

type AcceptPort = (port: MessagePort) => void
type RequestPort = (accept: AcceptPort, reject: (error: unknown) => void) => () => void
type SessionMessage = MessageEvent<string | ArrayBuffer | Blob> & { interrupted?: boolean }
type CloseFrame = { type: 'close', code?: number, reason?: string }
type SessionFrame =
  | { type: 'open', protocol?: string }
  | { type: 'suspended' | 'input-boundary' | 'drain' }
  | { type: 'data', data: string | globalThis.BufferSource, interrupted?: boolean }
  | CloseFrame

// The main process transfers a DOM MessagePort to the isolated preload. Its
// window message transfers ownership into this world; contextBridge cannot
// carry the port itself. Only the one window/origin and pending nonce match.
export function installSessionPort (win: typeof window) {
  if (typeof win.api?.requestSessionPort !== 'function') return
  const requestSessionPort = win.api.requestSessionPort.bind(win.api)
  const waiting = new Map<string, AcceptPort>()
  const origin = win.location.origin
  win.addEventListener('message', (event: MessageEvent<{ type: string, requestId: string }>) => {
    if (event.source !== win || event.origin !== origin ||
        event.data?.type !== 'electerm-session-port' || event.ports.length !== 1) return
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

  win.et.openSessionSocket = ({ pid, attachToken }, channel, url = '') => new SessionPortSocket((accept, reject) => {
    const requestId = win.crypto.randomUUID()
    waiting.set(requestId, accept)
    Promise.resolve().then(() => requestSessionPort(pid, attachToken, requestId, channel)).catch(error => {
      if (waiting.delete(requestId)) reject(error)
    })
    return () => waiting.delete(requestId)
  }, channel.route, url)
  win.et.openFileSocket = (session, channel) => openJsonSocket(win.et.openSessionSocket!(session, channel))

  // IronRDP's WASM bindings and spice-client construct their own WebSockets.
  // SPICE also opens child channels using its original socket.url. Give each
  // session an opaque hostname that these libraries can use and pass all other
  // URLs directly to Chromium. The capability never enters a URL or a log.
  const graphics = new Map<string, { session: DesktopSession, channel: SessionChannel }>()
  const suffix = '.electerm-session.invalid'
  win.et.graphicsTarget = <Route extends GraphicsRoute> (session: DesktopSession, route: Route, query: GraphicsSize) => {
    const channel = { route, id: session.pid, query, protocols: [] }
    if (route === 'vnc') return win.et.openSessionSocket!(session, channel) as GraphicsTarget<Route>
    const hostname = win.crypto.randomUUID() + suffix
    graphics.set(hostname, { session, channel })
    return 'wss://' + hostname + '/' + route
  }
  // Install before either graphics library is imported. A library can retain
  // this constructor and use it later for asynchronous SPICE subchannels.
  // Both clients use socket methods and events directly. An IPC socket has
  // its own prototype and fails instanceof WebSocket and native brand checks.
  win.WebSocket = new Proxy(win.WebSocket, {
    construct (NativeSocket, args: ConstructorParameters<typeof WebSocket>, newTarget) {
      if (!String(args[0]).includes(suffix)) return Reflect.construct(NativeSocket, args, newTarget)
      const url = new URL(args[0], win.location.href)
      if (!url.hostname.endsWith(suffix)) return Reflect.construct(NativeSocket, args, newTarget)
      const endpoint = graphics.get(url.hostname)
      if (!endpoint) throw new Error('Desktop session has ended')
      const protocols = ([] as string[]).concat(args[1] || [])
      return win.et.openSessionSocket!(endpoint.session, { ...endpoint.channel, protocols }, url.href)
    }
  })
  win.et.releaseSession = session => {
    for (const [key, { session: owner }] of graphics) {
      if (owner === session) graphics.delete(key)
    }
    return win.api!.releaseSession!(session.pid, session.attachToken)
  }
}

const attachTimeout = 10000

class SessionPortSocket extends EventTarget implements TerminalSocket {
  declare requestPort: RequestPort
  declare route: SessionChannel['route']
  declare url: string
  declare binaryType: SessionSocket['binaryType']
  declare graphics: boolean
  declare timer: ReturnType<typeof setTimeout>
  declare cancelRequest?: () => void
  declare moving?: boolean
  declare suspend?: ((ok: boolean) => void) | null
  declare pendingWrite?: Promise<void> | null
  declare closeFrame: CloseFrame
  declare canInterruptOutput: TerminalSocket['canInterruptOutput']
  declare onTerminalDrain: TerminalSocket['onTerminalDrain']
  declare addEventListener: SessionSocket['addEventListener']
  declare removeEventListener: SessionSocket['removeEventListener']
  readyState: SessionSocket['readyState'] = WebSocket.CONNECTING
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: SessionMessage) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: globalThis.CloseEvent) => void) | null = null
  protocol = ''
  port: MessagePort | null = null
  attached = false
  pendingInputBoundaries = 0

  constructor (requestPort: RequestPort, route: SessionChannel['route'], url: string) {
    super()
    this.requestPort = requestPort
    this.route = route
    this.url = url
    this.binaryType = route === 'terminals' ? 'arraybuffer' : 'blob'
    this.graphics = ['vnc', 'rdp', 'spice'].includes(route)
    this.addEventListener('open', event => this.onopen?.(event))
    this.addEventListener('message', event => this.onmessage?.(event))
    this.addEventListener('close', event => this.onclose?.(event))
    this.addEventListener('error', event => this.onerror?.(event))
    this.attach()
  }

  attach () {
    this.timer = setTimeout(() => this.finish(true), attachTimeout)
    this.cancelRequest = this.requestPort(port => {
      this.port = port
      if (this.readyState === WebSocket.CLOSING) {
        return this.closePort(port)
      }
      port.onmessage = (event: MessageEvent<SessionFrame>) => this.receive(event.data)
      port.onmessageerror = () => this.finish(true)
      port.addEventListener('close', () => {
        if (this.port !== port) return
        port.onmessage = port.onmessageerror = null
        const wasAttached = this.attached
        this.port = null
        this.attached = false
        this.pendingInputBoundaries = 0
        clearTimeout(this.timer)
        // Retry the same worker once per interruption, only after a working
        // attachment. Repeated losses during recovery fall through to the
        // terminal's normal disconnect UI and its configured reload policy.
        if (this.route === 'terminals' && this.readyState === WebSocket.OPEN && wasAttached) {
          this.attach()
          this.dispatchEvent(new Event('reattaching'))
        } else {
          this.finish(true)
        }
      }, { once: true })
      port.postMessage({ type: 'open' })
    }, () => this.finish(true))
  }

  // The worker echoes this marker behind output already in transit and
  // ahead of the next command. Never block the input on the round trip.
  markInputBoundary () {
    if (!this.port || !this.attached || this.route !== 'terminals' || this.readyState !== WebSocket.OPEN) return
    this.port.postMessage({ type: 'input-boundary' })
    this.pendingInputBoundaries++
  }

  suspendForMove () {
    if (this.route !== 'terminals' || !this.port || !this.attached || this.suspend || this.moving) return false
    const port = this.port
    this.moving = true
    this.dispatchEvent(new Event('reattaching'))
    return new Promise<boolean>(resolve => {
      const timeout = setTimeout(() => this.suspend?.(false), attachTimeout)
      this.suspend = ok => {
        clearTimeout(timeout)
        this.suspend = null
        resolve(ok && port === this.port)
      }
      port.postMessage({ type: 'suspend' })
    })
  }

  finishMove (moved: boolean) {
    if (moved) {
      // Closing the transport normally would also terminate the worker.
      this.onclose = null
      this.finish(false)
    } else if (this.readyState === WebSocket.OPEN && this.port) {
      this.port.postMessage({ type: 'open' })
    }
  }

  receive (message: SessionFrame) {
    if (message.type === 'open' && !this.attached) {
      clearTimeout(this.timer)
      this.attached = true
      this.moving = false
      this.protocol = message.protocol || ''
      const first = this.readyState === WebSocket.CONNECTING
      this.readyState = WebSocket.OPEN
      this.dispatchEvent(new Event(first ? 'open' : 'reattached'))
    } else if (message.type === 'suspended') {
      this.attached = false
      const done = this.suspend
      if (done) {
        if (this.onTerminalDrain) this.onTerminalDrain(() => done(true))
        else done(true)
      }
    } else if (message.type === 'close') {
      this.finish(false, message.code, message.reason)
    } else if (message.type === 'input-boundary' && this.pendingInputBoundaries) {
      this.pendingInputBoundaries--
    } else if (message.type === 'drain' && this.attached && this.route === 'terminals') {
      let port = this.port
      const done = () => {
        // A resize can replay callbacks from a partially parsed batch.
        if (!port || this.port !== port || !this.attached) return
        port.postMessage({ type: 'drained' })
        port = null
      }
      if (this.onTerminalDrain) this.onTerminalDrain(done)
      else done()
    } else if (message.type === 'data' && this.attached) {
      const payload = message.data
      const chunk = ArrayBuffer.isView(payload)
        ? payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
        : payload
      const data = this.binaryType === 'blob' && chunk instanceof ArrayBuffer ? new Blob([chunk]) : chunk
      const event: SessionMessage = new MessageEvent('message', { data })
      if (message.interrupted && this.route === 'terminals') event.interrupted = true
      this.dispatchEvent(event)
      if (this.graphics) {
        const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk).byteLength : chunk.byteLength
        this.port?.postMessage({ type: 'ack', bytes })
      }
    }
  }

  send (data: Parameters<SessionSocket['send']>[0]): SendResult {
    if (this.readyState === WebSocket.CONNECTING) {
      throw new DOMException('Terminal is connecting', 'InvalidStateError')
    }
    // Input typed while detached must never run later against a different
    // prompt. Returning false also keeps it out of the terminal broadcast.
    if (!this.port || !this.attached || this.moving || this.readyState !== WebSocket.OPEN) return false
    if (ArrayBuffer.isView(data)) {
      const { buffer, byteOffset, byteLength } = data
      data = byteLength === buffer.byteLength ? buffer : buffer.slice(byteOffset, byteOffset + byteLength)
    }
    if (!(data instanceof Blob) && !this.pendingWrite) {
      const frame: { type: 'data', data: typeof data, interrupt?: boolean } = { type: 'data', data }
      if (data === '\x03' && this.canInterruptOutput?.()) frame.interrupt = true
      this.port.postMessage(frame)
      return
    }
    // IronRDP wraps its outbound packets in Blobs. A utility process cannot
    // receive DOM Blobs, and their asynchronous conversion must not let a
    // later packet overtake them. Snapshot mutable buffers at send() time.
    const port = this.port
    const frame = data instanceof ArrayBuffer ? data.slice(0) : data
    const next = (this.pendingWrite || Promise.resolve()).then(async () => {
      const bytes = frame instanceof Blob ? await frame.arrayBuffer() : frame
      if (this.port === port && this.attached) port.postMessage({ type: 'data', data: bytes })
    }).catch(() => {
      if (this.port === port) this.finish(true)
    }).finally(() => {
      if (this.pendingWrite === next) this.pendingWrite = null
    })
    this.pendingWrite = next
  }

  closePort (port: MessagePort) {
    if (this.port !== port) return
    port.postMessage(this.closeFrame)
    this.finish(false, this.closeFrame.code, this.closeFrame.reason)
  }

  close (code?: number, reason?: string) {
    if (this.readyState >= WebSocket.CLOSING) return
    this.closeFrame = code === undefined ? { type: 'close' } : { type: 'close', code, reason: reason || '' }
    this.readyState = WebSocket.CLOSING
    // A port still in transit must receive the explicit close as soon as it
    // arrives. Otherwise the worker holds an intentionally closed tab open.
    const port = this.port
    if (!port) return
    if (this.pendingWrite) this.pendingWrite.then(() => this.closePort(port)).catch(() => this.finish(true))
    else this.closePort(port)
  }

  finish (failed: boolean, code = failed ? 1006 : 1000, reason = '') {
    if (this.readyState === WebSocket.CLOSED) return
    this.suspend?.(false)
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
    this.dispatchEvent(new globalThis.CloseEvent('close', { code, reason, wasClean: !failed }))
  }
}
