import type { DragEvent } from 'react'
import { clearDropIndicator, isDropAfterHalf, setDropIndicator } from '../../common/drop-position.ts'

// Both the footer buttons and settings rows put their ID on the drag owner.
// Nested icons and text can be the event target during a drag.
function showDropPosition (event: DragEvent) {
  event.preventDefault()
  const row = event.currentTarget
  setDropIndicator(row, isDropAfterHalf(event, row))
}

function startDrag (event: DragEvent) {
  const row = event.currentTarget
  const id = row.getAttribute('data-id')
  if (!id) return
  event.dataTransfer.setData('idDragged', id)
  // Keep the existing text payload for JS consumers. Numeric imports can
  // have the same spelling as an unrelated string ID.
  if (row.hasAttribute('data-numeric-id')) {
    event.dataTransfer.setData('numeric-command-id', '1')
  }
}

function leaveRow (event: DragEvent) {
  clearDropIndicator(event.currentTarget)
}

export default function onDrop (event: DragEvent, selector?: string) {
  event.preventDefault()
  const row = selector && event.target instanceof globalThis.Element
    ? event.target.closest(selector)
    : event.currentTarget
  if (!row) return
  clearDropIndicator(row)
  const from = event.dataTransfer.getData('idDragged')
  const to = row.getAttribute('data-id')
  if (!from || !to) return
  const idDragged = event.dataTransfer.getData('numeric-command-id') === '1' ? Number(from) : from
  const idDrop = row.hasAttribute('data-numeric-id') ? Number(to) : to
  window.store.adjustOrder('quickCommands', idDragged, idDrop, isDropAfterHalf(event, row))
}

export const commandDragHandlers = {
  onDragOver: showDropPosition,
  onDragStart: startDrag,
  onDragEnter: showDropPosition,
  onDragLeave: leaveRow,
  onDrop
}
