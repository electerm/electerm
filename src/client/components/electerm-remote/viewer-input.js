import { containRect, eventToRemotePos } from '../common/remote-pointer.js'
import { swapCtrlCmdCode } from '../common/swap-ctrl-cmd.js'
import { isMac } from '../../common/platform.js'

const modifiers = [
  ['ctrlKey', 'ControlLeft', 'ControlRight'],
  ['metaKey', 'MetaLeft', 'MetaRight'],
  ['shiftKey', 'ShiftLeft', 'ShiftRight'],
  ['altKey', 'AltLeft', 'AltRight']
]

export function bindViewerInput (video, { send, setFocus }, swapCtrlCmd = false) {
  const listeners = new window.AbortController()
  const { signal } = listeners
  let frame
  let pending
  const buttons = new Set()
  const commandKeys = new Set()
  const heldModifiers = new Set()
  let focused = false

  function focus (active) {
    if (focused === active) return
    focused = active
    setFocus(active)
  }

  function release () {
    buttons.clear()
    commandKeys.clear()
    heldModifiers.clear()
    pending = null
    send({ type: 'release' })
  }

  // A canceled pointer gesture can leave keyboard focus on the video.
  function blur () {
    focus(false)
    release()
  }

  function sendKey (code, down) {
    send({ type: 'key', code: swapCtrlCmd ? swapCtrlCmdCode(code) : code, down })
  }

  function setModifier (code, down) {
    if (heldModifiers.has(code) === down) return
    if (down) heldModifiers.add(code)
    else heldModifiers.delete(code)
    sendKey(code, down)
    // macOS may omit keyup for keys pressed with Command. Keep unrelated
    // modifiers and mouse buttons held until their own up events.
    if (!down && code.startsWith('Meta') && !heldModifiers.has('MetaLeft') && !heldModifiers.has('MetaRight')) {
      for (const key of commandKeys) sendKey(key, false)
      commandKeys.clear()
    }
  }

  // A modifier can already be held when the video gains focus, or its
  // keyup can be lost. Reconcile the physical keys before mapping them.
  function syncModifiers (event) {
    for (const [flag, left, right] of modifiers) {
      if (event[flag] === false) {
        setModifier(left, false)
        setModifier(right, false)
      } else if (event[flag] && !heldModifiers.has(left) && !heldModifiers.has(right)) {
        setModifier(left, true)
      }
    }
  }

  // Handle keys before Electerm's document-level shortcut listener. Never
  // take keys from the local UI just because this tab is connected.
  function key (event) {
    if (event.target !== video) return
    event.preventDefault()
    event.stopPropagation()
    const down = event.type === 'keydown'
    const code = event.code.replace(/^OS(Left|Right)$/, 'Meta$1')
    const modifier = modifiers.find(([, left, right]) => code === left || code === right)
    if (modifier) {
      const [flag, left, right] = modifier
      setModifier(code, down)
      // A missing keydown is inferred as left, even for a right-side keyup.
      if (!down && event[flag] === false) setModifier(code === left ? right : left, false)
      return
    }
    if (down) syncModifiers(event)
    sendKey(code, down)
    if (!isMac) return
    if (!down) commandKeys.delete(code)
    else if (event.metaKey) commandKeys.add(code)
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
      syncModifiers(event)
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
  window.addEventListener('focus', () => {
    if (video.ownerDocument?.activeElement === video) focus(true)
  }, { signal })
  window.addEventListener('keydown', key, { signal, capture: true })
  window.addEventListener('keyup', key, { signal, capture: true })
  return () => {
    window.cancelAnimationFrame(frame)
    listeners.abort()
    blur()
  }
}
