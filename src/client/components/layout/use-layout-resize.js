import { useCallback, useEffect, useRef } from 'react'
import { getSplitAxes } from './layout-splits.js'

const keyboardStep = 0.02
const keyboardStepLarge = 0.1

function axisOf (layout, index) {
  return getSplitAxes(layout)[index]
}

function axisSize (el, axis) {
  const rect = el.parentElement.getBoundingClientRect()
  return axis === 'x' ? rect.width : rect.height
}

/**
 * Dragging a split-layout divider. Pointer capture keeps the gesture alive over
 * terminals and remote desktop canvases, which would otherwise swallow the
 * moves, and the window listeners still end it if the handle itself unmounts
 * mid-drag. Store updates are coalesced to one per frame.
 */
export default function useLayoutResize () {
  const dragRef = useRef(null)
  const frameRef = useRef(0)

  const endDrag = useCallback(() => {
    const drag = dragRef.current
    if (!drag) {
      return
    }
    dragRef.current = null
    window.cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
    window.removeEventListener('pointermove', drag.onMove)
    window.removeEventListener('pointerup', drag.onEnd)
    window.removeEventListener('pointercancel', drag.onEnd)
    document.body.classList.remove('layout-resizing', 'layout-resizing-x', 'layout-resizing-y')
    drag.el.classList.remove('dragging')
    if (drag.el.hasPointerCapture && drag.el.hasPointerCapture(drag.pointerId)) {
      drag.el.releasePointerCapture(drag.pointerId)
    }
    if (drag.pending !== null) {
      window.store.setLayoutSplit(drag.index, drag.pending, drag.total)
    }
    window.store.saveLayoutSplits()
  }, [])

  useEffect(() => endDrag, [endDrag])

  const onHandlePointerDown = useCallback((e, index) => {
    const axis = axisOf(window.store.layout, index)
    if (e.button > 0 || !axis || dragRef.current) {
      return
    }
    const el = e.currentTarget
    const rect = el.parentElement.getBoundingClientRect()
    const total = axis === 'x' ? rect.width : rect.height
    if (!(total > 0)) {
      return
    }
    e.preventDefault()
    const origin = axis === 'x' ? rect.left : rect.top
    const drag = {
      index,
      total,
      el,
      pointerId: e.pointerId,
      pending: null
    }
    drag.onMove = ev => {
      if (ev.pointerId !== drag.pointerId) {
        return
      }
      const pos = axis === 'x' ? ev.clientX : ev.clientY
      drag.pending = (pos - origin) / total
      if (!frameRef.current) {
        frameRef.current = window.requestAnimationFrame(() => {
          frameRef.current = 0
          const value = drag.pending
          drag.pending = null
          if (value !== null) {
            window.store.setLayoutSplit(drag.index, value, drag.total)
          }
        })
      }
    }
    drag.onEnd = ev => {
      if (ev.pointerId === drag.pointerId) {
        endDrag()
      }
    }
    dragRef.current = drag
    el.classList.add('dragging')
    document.body.classList.add('layout-resizing', 'layout-resizing-' + axis)
    if (el.setPointerCapture) {
      el.setPointerCapture(e.pointerId)
    }
    el.focus({ preventScroll: true })
    window.addEventListener('pointermove', drag.onMove)
    window.addEventListener('pointerup', drag.onEnd)
    window.addEventListener('pointercancel', drag.onEnd)
  }, [endDrag])

  const onHandleKeyDown = useCallback((e, index) => {
    const axis = axisOf(window.store.layout, index)
    const keys = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (!axis || !keys.includes(e.key)) {
      return
    }
    e.preventDefault()
    const total = axisSize(e.currentTarget, axis)
    const step = e.shiftKey ? keyboardStepLarge : keyboardStep
    const dir = e.key === keys[0] ? -1 : 1
    window.store.nudgeLayoutSplit(index, dir * step, total)
    window.store.saveLayoutSplits()
  }, [])

  const onHandleDoubleClick = useCallback((e, index) => {
    const axis = axisOf(window.store.layout, index)
    if (!axis) {
      return
    }
    window.store.resetLayoutSplit(index, axisSize(e.currentTarget, axis))
    window.store.saveLayoutSplits()
  }, [])

  return {
    onHandlePointerDown,
    onHandleKeyDown,
    onHandleDoubleClick
  }
}
