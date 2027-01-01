import type { DeviceEvent, Session } from 'ironrdp-wasm'
import type { IronRdp } from '../../types/rdp'
import { errorText } from '../../common/error-text.ts'
import { eventToRemotePos } from '../common/remote-pointer.ts'
import { getScancode } from './code-scan.ts'

type InputSession = Pick<Session, 'applyInputs'>

interface RdpInputOptions {
  getSession(): InputSession | null
  getIronRdp(): Pick<IronRdp, 'DeviceEvent' | 'InputTransaction'>
  swapCtrlCmd(): boolean
  syncMenuShortcuts(): void
  syncClipboard(): void
  onError(message: string): void
}

// The canvas can outlive a connection attempt. Read the active session and
// modifier preference at dispatch time so retries and toggles need no rebind.
export function createRdpInput (options: RdpInputOptions) {
  let canvas: globalThis.HTMLCanvasElement | null = null
  let listeners: AbortController | undefined
  let frame: number | null = null
  let pending: ReturnType<typeof eventToRemotePos> | null = null

  function send (session: InputSession, event: DeviceEvent) {
    const { InputTransaction } = options.getIronRdp()
    const transaction = new InputTransaction()
    transaction.addEvent(event)
    session.applyInputs(transaction)
  }

  function key (event: globalThis.KeyboardEvent) {
    event.preventDefault()
    event.stopPropagation()
    const session = options.getSession()
    if (!session) return
    const code = getScancode(event.code, options.swapCtrlCmd())
    if (code === undefined) return
    const down = event.type === 'keydown'
    try {
      const { DeviceEvent } = options.getIronRdp()
      send(session, down ? DeviceEvent.keyPressed(code) : DeviceEvent.keyReleased(code))
    } catch (err) {
      options.onError(`Key ${down ? 'press' : 'release'} error: ${errorText(err)}`)
    }
  }

  function cancelPendingMove () {
    if (frame !== null) window.cancelAnimationFrame(frame)
    frame = null
    pending = null
  }

  function flushMouseMove () {
    const pos = pending
    pending = null
    frame = null
    const session = options.getSession()
    if (!pos || !session) return
    try {
      send(session, options.getIronRdp().DeviceEvent.mouseMove(pos.x, pos.y))
    } catch {
      // Suppress frequent mouse move errors.
    }
  }

  function mouseMove (event: MouseEvent) {
    if (!canvas || !options.getSession()) return
    // High polling rate mice can otherwise flood the session loop.
    pending = eventToRemotePos(event, canvas, canvas.width, canvas.height)
    if (frame === null) {
      const id = window.requestAnimationFrame(() => {
        if (frame === id) flushMouseMove()
      })
      frame = id
    }
  }

  function button (event: MouseEvent) {
    event.preventDefault()
    const down = event.type === 'mousedown'
    if (down) canvas?.focus()
    // A click must land at the latest position, even between frames.
    if (frame !== null) {
      window.cancelAnimationFrame(frame)
      flushMouseMove()
    }
    const session = options.getSession()
    if (!session) return
    try {
      const { DeviceEvent } = options.getIronRdp()
      send(session, down
        ? DeviceEvent.mouseButtonPressed(event.button)
        : DeviceEvent.mouseButtonReleased(event.button))
    } catch (err) {
      options.onError(`Mouse ${down ? 'down' : 'up'} error: ${errorText(err)}`)
    }
  }

  function wheel (event: globalThis.WheelEvent) {
    event.preventDefault()
    const session = options.getSession()
    if (!session) return
    try {
      const { DeviceEvent } = options.getIronRdp()
      if (event.deltaY !== 0) send(session, DeviceEvent.wheelRotations(true, event.deltaY > 0 ? -1 : 1, 1))
      if (event.deltaX !== 0) send(session, DeviceEvent.wheelRotations(false, event.deltaX > 0 ? -1 : 1, 1))
    } catch (err) {
      options.onError(`Wheel error: ${errorText(err)}`)
    }
  }

  // React passes null on detach, including when it replaces the canvas.
  function setCanvas (next: globalThis.HTMLCanvasElement | null) {
    if (canvas === next) return
    listeners?.abort()
    cancelPendingMove()
    canvas = next
    if (!canvas) {
      options.syncMenuShortcuts()
      return
    }
    listeners = new AbortController()
    const { signal } = listeners
    canvas.addEventListener('keydown', key, { signal })
    canvas.addEventListener('keyup', key, { signal })
    canvas.addEventListener('mousemove', mouseMove, { signal })
    canvas.addEventListener('mousedown', button, { signal })
    canvas.addEventListener('mouseup', button, { signal })
    canvas.addEventListener('wheel', wheel, { signal, passive: false })
    canvas.addEventListener('contextmenu', event => event.preventDefault(), { signal })
    canvas.addEventListener('focus', () => {
      options.syncMenuShortcuts()
      options.syncClipboard()
    }, { signal })
    canvas.addEventListener('blur', options.syncMenuShortcuts, { signal })
  }

  return {
    get canvas () { return canvas },
    setCanvas,
    cancelPendingMove
  }
}
