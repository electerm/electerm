// A swipe scrolls. Hold a row to lift it, then release for its menu or
// slide to drag. Only opt-in sources participate. A matching drag kind
// also accepts drops, with data-touch-drop for separate targets/handles.
const holdMs = 400
const slop = 10
// In-document gestures also emit dragend on cancellation, without screen
// coordinates. They cannot represent a native drop outside the window.
const touchDrags = new WeakSet<globalThis.DataTransfer>()
export const isTouchDrag = (data: globalThis.DataTransfer | null) => data !== null && touchDrags.has(data)
const controls = 'input,textarea,select,button,a,[contenteditable],[role="button"],.drag-handle,.list-item-actions,[data-touch-ignore]'

type Point = Pick<globalThis.Touch, 'clientX' | 'clientY'>

interface Press {
  first: Point & { identifier: number }
  last: Point
  row: globalThis.Element
  source: globalThis.HTMLElement | null
  menu: globalThis.Element | null
  timer: ReturnType<typeof setTimeout>
  held?: boolean
  data?: globalThis.DataTransfer
  preview?: globalThis.HTMLDivElement
  target?: globalThis.Element | null
  frame?: number | null
  scroller?: globalThis.Element
}

// Scroll the nearest list with room in the requested direction. This also
// handles a horizontal tab strip and a list nested inside a scrollable panel.
function scrollAtEdge ({ clientX, clientY }: Point) {
  const hit = document.elementFromPoint(clientX, clientY)
  for (let el = hit; el && el !== document.body; el = el.parentElement) {
    const vertical = el.scrollHeight > el.clientHeight
    const horizontal = el.scrollWidth > el.clientWidth
    if (!vertical && !horizontal) continue
    const { overflowX, overflowY } = window.getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    const dx = horizontal && /auto|scroll/.test(overflowX) ? edgeStep(clientX, rect.left, rect.right) : 0
    const dy = vertical && /auto|scroll/.test(overflowY) ? edgeStep(clientY, rect.top, rect.bottom) : 0
    if (!dx && !dy) continue
    const { scrollLeft, scrollTop } = el
    el.scrollLeft += dx
    el.scrollTop += dy
    if (el.scrollLeft !== scrollLeft || el.scrollTop !== scrollTop) return el
  }
  return undefined
}

function edgeStep (position: number, start: number, end: number) {
  const margin = Math.min(36, (end - start) / 4)
  if (position < start + margin) return -Math.ceil((start + margin - position) / 4)
  if (position > end - margin) return Math.ceil((position - end + margin) / 4)
  return 0
}

export function installTouchDrag () {
  const controller = new AbortController()
  const capture = { capture: true, signal: controller.signal }
  let press: Press | null

  function send (type: string, el: globalThis.Element, touch: Point, relatedTarget: globalThis.Element | null = null) {
    return el.dispatchEvent(new window.DragEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: touch.clientX,
      clientY: touch.clientY,
      dataTransfer: press?.data,
      relatedTarget
    }))
  }

  function cancel () {
    if (!press) return
    const { source, row, timer, target, preview, last } = press
    clearTimeout(timer)
    if (press.frame) window.cancelAnimationFrame(press.frame)
    window.removeEventListener('touchmove', move, { capture: true })
    window.removeEventListener('touchend', end, { capture: true })
    row.classList.remove('touch-pressed', 'touch-held')
    preview?.remove()
    if (target) send('dragleave', target, last)
    if (preview && source) send('dragend', source, last)
    press = null
  }

  function start (e: globalThis.TouchEvent) {
    cancel()
    if (e.touches.length !== 1) return
    const target = e.target as globalThis.Element
    const source = target.closest?.<globalThis.HTMLElement>('[data-touch-drag]')
    const menu = target.closest?.('[data-touch-menu]')
    const row = source || menu
    if (!row) return
    const control = target.closest(controls)
    // A quick command is itself a button. Nested buttons keep their taps.
    if (control && control !== row) return
    // WebKit can update the original Touch object as the finger moves.
    const { clientX, clientY, identifier } = e.touches[0]
    const first = { clientX, clientY, identifier }
    const timer = setTimeout(() => {
      if (!press || !row.isConnected) return cancel()
      press.held = true
      row.classList.add('touch-held')
    }, holdMs)
    press = { first, last: first, row, source, menu, timer }
    row.classList.add('touch-pressed')
    // Only an active row gesture needs non-passive listeners.
    window.addEventListener('touchmove', move, { capture: true, passive: false })
    window.addEventListener('touchend', end, { capture: true, passive: false })
  }

  function moved (touch: Point, { clientX, clientY }: Point) {
    return Math.hypot(touch.clientX - clientX, touch.clientY - clientY) > slop
  }

  function targetAt ({ clientX, clientY }: Point) {
    const source = press?.source
    if (!source) return null
    const kind = source.dataset.touchDrag
    const hit = document.elementFromPoint(clientX, clientY)
    // Animated items can slide underneath a stationary finger between the
    // last touchmove and touchend. Let their container own hit testing.
    const target = hit?.closest(`[data-touch-drop-group="${kind}"]`) ||
      hit?.closest(`[data-touch-drop="${kind}"],[data-touch-drag="${kind}"]`)
    return target === source ? null : target
  }

  function beginDrag (press: Press) {
    const { source, first } = press
    if (!source) return
    press.data = new window.DataTransfer()
    touchDrags.add(press.data)
    if (!send('dragstart', source, first)) return
    const preview = document.createElement('div')
    preview.className = 'touch-drag-preview'
    preview.textContent = source.dataset.touchLabel || source.innerText.trim()
    document.body.appendChild(preview)
    press.preview = preview
    send('drag', source, first)
    return preview
  }

  function move (e: globalThis.TouchEvent) {
    if (!press) return
    const touch = e.touches[0]
    if (e.touches.length !== 1 || touch.identifier !== press.first.identifier || !press.row.isConnected) {
      return cancel()
    }
    if (!press.held) {
      if (moved(touch, press.first)) cancel()
      return
    }
    if (!e.cancelable) return cancel()
    e.preventDefault()
    let { preview } = press
    if (!preview) {
      if (!moved(touch, press.first)) return
      preview = beginDrag(press)
      if (!preview) return cancel()
    }
    press.last = { clientX: touch.clientX, clientY: touch.clientY }
    preview.style.transform = `translate(${touch.clientX}px,${touch.clientY}px) translate(-50%,-150%)`
    updateTarget(press, touch)
    if (!press.frame) press.frame = window.requestAnimationFrame(scroll)
  }

  function scroll () {
    if (!press) return
    press.frame = null
    if (!press.row.isConnected) return cancel()
    const scroller = scrollAtEdge(press.last)
    if (scroller) {
      press.scroller = scroller
      updateTarget(press, press.last)
      press.frame = window.requestAnimationFrame(scroll)
    }
  }

  function updateTarget (press: Press, touch: Point) {
    const { target } = press
    const next = targetAt(touch)
    if (next !== target) {
      if (target) send('dragleave', target, touch, next)
      if (next) send('dragenter', next, touch, target)
      press.target = next
    }
    if (next) send('dragover', next, touch)
  }

  function end (e: globalThis.TouchEvent) {
    if (!press) return
    const { row, menu, first, held, target, preview } = press
    const touch = e.changedTouches[0]
    if (!held || e.touches.length || touch?.identifier !== first.identifier || !row.isConnected) {
      return cancel()
    }
    // Suppress the compatibility click (e.g. executing a quick command).
    e.preventDefault()
    if (target && target === targetAt(touch)) send('drop', target, touch)
    const openMenu = menu && !preview && !moved(touch, first)
    cancel()
    if (openMenu) {
      menu.dispatchEvent(new window.MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: touch.clientX,
        clientY: touch.clientY
      }))
    }
  }

  function preventNative (e: MouseEvent & { dataTransfer?: globalThis.DataTransfer | null }) {
    if (!press || !press.row.contains(e.target as globalThis.Node | null)) return
    if (e.type === 'dragstart' && press.data && e.dataTransfer === press.data) return
    e.preventDefault()
    e.stopPropagation()
  }

  window.addEventListener('touchstart', start, { ...capture, passive: true })
  window.addEventListener('touchcancel', cancel, capture)
  window.addEventListener('contextmenu', preventNative, capture)
  window.addEventListener('dragstart', preventNative, capture)
  window.addEventListener('scroll', e => {
    if (press && e.target !== press.scroller && (e.target as globalThis.Node).contains?.(press.row)) cancel()
  }, capture)
  window.addEventListener('blur', cancel, { signal: controller.signal })
  window.addEventListener('pagehide', cancel, { signal: controller.signal })
  return () => {
    cancel()
    controller.abort()
  }
}
