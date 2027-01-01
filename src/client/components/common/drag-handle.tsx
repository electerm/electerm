import { useEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent, type PointerEvent } from 'react'
import classNames from 'classnames'
import './drag-handle.styl'

type DragHandleProps = Omit<ComponentPropsWithoutRef<'div'>, 'onResize' | 'onReset'> & {
  axis?: 'x' | 'y'
  unit?: '%' | 'px'
  value: number
  min?: number
  max?: number
  reverse?: boolean
  focusOnDrag?: boolean
  onResize: (value: number, finished: boolean, totalPixels: number) => void
  getSavedValue?: () => number | undefined
  onResizeCancel?: () => void
  onReset?: (totalPixels: number) => void
}

// Values are percentages of the parent along the movement axis, or pixels
// for panels. A reversed panel grows towards the left. onResize receives
// (value, finished, totalPixels) so callers can defer saving until release.
export default function DragHandle ({
  axis = 'x',
  unit = '%',
  value,
  min = 0,
  max = 100,
  reverse = false,
  focusOnDrag = true,
  onResize,
  getSavedValue,
  onResizeCancel,
  onReset,
  className,
  ...props
}: DragHandleProps) {
  const cleanup = useRef<(() => void) | null>(null)
  const title = window.translate('resize')
  const horizontal = axis === 'x'
  const coordinate = horizontal ? 'clientX' : 'clientY'
  const direction = reverse ? -1 : 1
  const clamp = (size: number) => Math.max(min, Math.min(max, size))

  function measure (el: globalThis.HTMLDivElement) {
    const rect = el.parentElement!.getBoundingClientRect()
    return horizontal ? rect.width : rect.height
  }

  useEffect(() => () => cleanup.current?.(), [])

  function startDrag (event: PointerEvent<globalThis.HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || cleanup.current) return
    const el = event.currentTarget
    const total = measure(el)
    if (!total) return
    event.preventDefault()
    const { pointerId, pointerType } = event
    el.setPointerCapture(pointerId)
    if (focusOnDrag) el.focus({ preventScroll: true })
    el.classList.add('dragging')

    // Keep the starting geometry even when the parent itself is resized.
    const start = event[coordinate]
    const scale = direction * (unit === '%' ? 100 / total : 1)
    // A narrow viewport can hide part of a saved width. Capture it before
    // the first live resize writes a smaller value.
    const savedValue = getSavedValue?.() ?? value
    let position = start
    let frame = 0
    let lastValue = value
    let previewed = false
    const pressedPens = new Set<number>()

    function resize (finished: boolean) {
      const next = clamp(value + (position - start) * scale)
      // A click or drag against a limit must preserve any larger saved size.
      // Still commit a changed value if the last frame already previewed it.
      if (next === lastValue && (!finished || next === value)) return
      lastValue = next
      if (!finished) previewed = true
      onResize(next, finished, total)
    }

    function move (event: globalThis.PointerEvent) {
      // VirtualBox on Linux can report a USB tablet as a mouse on press
      // and release, but as a pen with a different ID during movement.
      // Those moves still target the handle and have no separate pen press.
      const tabletMove = pointerType === 'mouse' && event.pointerType === 'pen' &&
        event.isPrimary && (event.buttons & 1) && event.target === el &&
        !pressedPens.has(event.pointerId)
      if (event.pointerId !== pointerId && !tabletMove) return
      // Release may have happened outside the window after capture was lost.
      if (!(event.buttons & 1)) return finish(event)
      if (event[coordinate] === position) return
      position = event[coordinate]
      if (!frame) {
        frame = window.requestAnimationFrame(() => {
          frame = 0
          resize(false)
        })
      }
    }

    function finish (event: globalThis.PointerEvent | globalThis.FocusEvent) {
      const isPointer = 'pointerId' in event
      if (isPointer && event.pointerId !== pointerId) {
        // A pinch changes client coordinates even for a stationary finger.
        // Drop the drag and undo any preview before page zoom starts.
        if (event.type === 'pointerdown' && pointerType === 'touch' && event.pointerType === 'touch') {
          cleanup.current?.()
          if (!previewed) return
          if (onResizeCancel) onResizeCancel()
          else onResize(savedValue, false, total)
          return
        }
        if (event.pointerType === 'pen') {
          if (event.type === 'pointerdown') pressedPens.add(event.pointerId)
          else pressedPens.delete(event.pointerId)
        }
        return
      }
      cleanup.current?.()
      if (isPointer && event.type === 'pointerup') position = event[coordinate]
      resize(true)
    }

    // Electron can drop capture mid-drag. Listen on the window until release,
    // even when the pointer crosses a terminal or a remote desktop canvas.
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', finish, options)
    window.addEventListener('pointerdown', finish, options)
    window.addEventListener('pointercancel', finish, options)
    window.addEventListener('blur', finish, { signal: controller.signal })
    cleanup.current = () => {
      controller.abort()
      window.cancelAnimationFrame(frame)
      el.classList.remove('dragging')
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId)
      cleanup.current = null
    }
  }

  function onKeyDown (event: KeyboardEvent<globalThis.HTMLDivElement>) {
    const keys = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const step = (unit === '%' ? 2 : 10) * (event.shiftKey ? 5 : 1)
    const delta = event.key === keys[0] ? -step : step
    const next = clamp(value + delta * direction)
    if (next !== value) onResize(next, true, measure(event.currentTarget))
  }

  return (
    <div
      role='separator'
      tabIndex={0}
      title={title}
      aria-label={title}
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(value)}
      aria-valuetext={Math.round(value) + unit}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      className={classNames('drag-handle', 'drag-handle-' + axis, className)}
      onPointerDown={startDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset && (event => onReset(measure(event.currentTarget)))}
      {...props}
    >
      <div className='drag-handle-grip' />
    </div>
  )
}

export function PanelDragHandle ({ reverse, ...props }: Omit<DragHandleProps, 'className' | 'style' | 'unit'>) {
  return (
    <DragHandle
      {...props}
      className='panel-handle'
      style={reverse ? { left: 0 } : { right: 0 }}
      unit='px'
      reverse={reverse}
    />
  )
}
