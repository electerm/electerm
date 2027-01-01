import { useState, type DragEvent } from 'react'

// Touch events keep targeting the original DOM node. Retain just that row
// outside the visible range while edge scrolling a virtualized list.
export default function useDragWindow (start: number, end: number, length: number) {
  const [dragged, setDragged] = useState(-1)
  const indices = Array.from({ length: end - start }, (_, i) => start + i)
  if (dragged >= 0 && dragged < length) {
    if (dragged < start) indices.unshift(dragged)
    else if (dragged >= end) indices.push(dragged)
  }
  return {
    indices,
    dragProps: {
      onDragStart: (e: DragEvent) => {
        const row = (e.target as globalThis.Element).closest<globalThis.HTMLElement>('[data-virtual-index]')
        if (row) setDragged(Number(row.dataset.virtualIndex))
      },
      onDragEnd: () => setDragged(-1)
    }
  }
}
