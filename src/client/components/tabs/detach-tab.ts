interface DragEnd extends Pick<MouseEvent, 'screenX' | 'screenY'> {
  dataTransfer: Pick<globalThis.DataTransfer, 'dropEffect'> | null
}

type WindowBounds = Pick<globalThis.DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>

export default function isDragOutsideWindow (event: DragEnd, bounds: WindowBounds) {
  if (event.dataTransfer?.dropEffect !== 'none') {
    return false
  }
  const { screenX, screenY } = event
  const { x, y, width, height } = bounds
  return Number.isFinite(screenX) &&
    Number.isFinite(screenY) &&
    (screenX < x || screenX > x + width || screenY < y || screenY > y + height)
}
