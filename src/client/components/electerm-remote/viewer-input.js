import { containRect, eventToRemotePos } from '../common/remote-pointer.js'
import { isMac } from '../../common/platform.js'

export function bindViewerInput (video, { send, setFocus }) {
  const listeners = new window.AbortController()
  const { signal } = listeners
  let frame
  let pending
  const buttons = new Set()
  const commandKeys = new Set()
  let focused = false

  function focus (active) {
    if (focused === active) return
    focused = active
    setFocus(active)
  }

  function release () {
    buttons.clear()
    commandKeys.clear()
    pending = null
    send({ type: 'release' })
  }

  // A canceled pointer gesture can leave keyboard focus on the video.
  function blur () {
    focus(false)
    release()
  }

  // Handle keys before Electerm's document-level shortcut listener. Never
  // take keys from the local UI just because this tab is connected.
  function key (event) {
    if (event.target !== video) return
    event.preventDefault()
    event.stopPropagation()
    send({ type: 'key', code: event.code, down: event.type === 'keydown' })
    // macOS may omit keyup for keys pressed with Command. Keep unrelated
    // modifiers and mouse buttons held until their own up events.
    if (!isMac) return
    if (event.type === 'keyup') {
      commandKeys.delete(event.code)
      if (event.key === 'Meta' && !event.metaKey) {
        for (const code of commandKeys) send({ type: 'key', code, down: false })
        commandKeys.clear()
      }
    } else if (event.metaKey && !['Meta', 'Alt', 'Control', 'Shift'].includes(event.key)) {
      commandKeys.add(event.code)
    }
  }

  function pointer (event) {
    const { videoWidth: w, videoHeight: h } = video
    const rect = containRect(video, w, h)
    if (!rect || w < 2 || h < 2) return
    if (!buttons.size && (
      event.clientX < rect.left || event.clientX >= rect.left + w * rect.scale ||
      event.clientY < rect.top || event.clientY >= rect.top + h * rect.scale
    )) return
    event.preventDefault()
    const pos = eventToRemotePos(event, video, w, h)
    const x = pos.x / (w - 1)
    const y = pos.y / (h - 1)
    if (event.type === 'pointermove') {
      pending = { type: 'move', x, y }
      if (!frame) {
        frame = window.requestAnimationFrame(() => {
          if (pending) send(pending)
          frame = null
          pending = null
        })
      }
      return
    }
    pending = null
    if (event.type === 'wheel') {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1
      return send({ type: 'wheel', dx: event.deltaX * unit, dy: event.deltaY * unit, x, y })
    }
    const down = event.type === 'mousedown'
    if (down) {
      video.focus()
      buttons.add(event.button)
    } else if (!buttons.delete(event.button)) return
    send({ type: 'button', down, button: event.button, clicks: event.detail, x, y })
  }

  video.addEventListener('focus', () => focus(true), { signal })
  video.addEventListener('blur', blur, { signal })
  video.addEventListener('pointercancel', release, { signal })
  video.addEventListener('contextmenu', event => event.preventDefault(), { signal })
  // Pointer capture keeps drags on the surface. Use mouse transitions for
  // button chords (pointerup only fires on the last release) and click count.
  video.addEventListener('pointerdown', ev => video.setPointerCapture(ev.pointerId), { signal })
  for (const type of ['mousedown', 'pointermove', 'mouseup', 'wheel']) {
    video.addEventListener(type, pointer, { signal, passive: false })
  }
  window.addEventListener('blur', blur, { signal })
  window.addEventListener('keydown', key, { signal, capture: true })
  window.addEventListener('keyup', key, { signal, capture: true })
  return () => {
    window.cancelAnimationFrame(frame)
    listeners.abort()
    blur()
  }
}
