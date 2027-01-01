import type { DragEvent } from 'react'
import { dropTab, isTabDrag } from './on-tab-drop.ts'

type TabRow = globalThis.HTMLDivElement | null
type TabElement = globalThis.HTMLElement & { dataset: { id: string } }

export function clearTabPreview (row: TabRow) {
  if (!row?.hasAttribute('data-preview')) return
  for (const tab of row.querySelectorAll<TabElement>('.tab[data-id]')) tab.style.removeProperty('transform')
  row.style.removeProperty('--insert-x')
  delete row.dataset.insert
  delete row.dataset.preview
}

// Use the same untransformed midpoints for preview and drop, including
// when the strip scrolls underneath a stationary pointer.
export function dragOverStrip (e: DragEvent, row: TabRow, batch: number) {
  if (!row || !isTabDrag(e.dataTransfer)) return
  e.preventDefault()
  const tabs = Array.from(row.querySelectorAll<TabElement>('.tab[data-id]'))
  // Pinning is independent of the stored order. Only reorder within the
  // source group, even when the pointer passes the pin boundary.
  const pinned = e.dataTransfer.types.includes('frompinnedtab')
  const group = tabs.filter(tab => tab.hasAttribute('data-pinned') === pinned)
  const source = group.find(tab => tab.hasAttribute('data-dragging'))
  const x = e.clientX - row.getBoundingClientRect().left
  const before = group.length
    ? group.find(tab => x < tab.offsetLeft + tab.offsetWidth / 2)
    : pinned && tabs[0]
  const target = before || group.at(-1) || tabs.at(-1)
  if (e.type === 'drop') {
    clearTabPreview(row)
    return dropTab(e, batch, target?.dataset, true, !before)
  }
  if (!target) return
  const index = group.indexOf(target) + Number(!before)
  if (row.dataset.preview === String(index)) return
  const left = target.offsetLeft + (before ? 0 : target.offsetWidth + 1)
  if (!source) {
    row.dataset.insert = ''
    row.style.setProperty('--insert-x', (left - 2) + 'px')
  } else {
    const from = group.indexOf(source)
    const width = source.offsetWidth + 1
    const shift = left - source.offsetLeft - (index > from ? width : 0)
    group.forEach((tab, i) => {
      let dx = 0
      if (tab === source) dx = shift
      else if (i >= index && i < from) dx = width
      else if (i > from && i < index) dx = -width
      tab.style.transform = dx ? `translateX(${dx}px)` : ''
    })
  }
  row.dataset.preview = String(index)
  return undefined
}
