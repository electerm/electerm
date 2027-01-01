import { isSplitLayout, splitConfig } from '../common/constants/layout.ts'
import { tabsInDisplayOrder } from '../common/tab-order.ts'

interface PaneTab {
  id: string
  batch: number
}

interface CountedTab extends PaneTab {
  tabCount: number
}

interface TabSelection {
  activeId: string
  currentBatch: number
  paneIds: readonly (string | undefined)[]
}

export function paneCount (layout: string) {
  return isSplitLayout(layout) ? splitConfig[layout].children : 1
}

// IPC callers can supply a string or a pane outside the current layout.
export function resolveTabBatch (layout: string, requested: number | string | undefined, current: number) {
  const count = paneCount(layout)
  for (const value of [requested, current]) {
    const batch = Number(value)
    if (Number.isInteger(batch) && batch >= 0 && batch < count) return batch
  }
  return 0
}

// Shortcuts follow the underlying order, skipping tabs in other panes.
export function adjacentTab (tabs: readonly PaneTab[], activeId: string, direction: 1 | -1) {
  const start = tabs.findIndex(t => t.id === activeId)
  const current = tabs[start]
  if (!current) return undefined
  for (let step = 1; step < tabs.length; step++) {
    const tab = tabs[(start + direction * step + tabs.length) % tabs.length]
    if (tab?.batch === current.batch) return tab
  }
  return undefined
}

export function tabsToClose<T extends PaneTab & { isPinned?: boolean }> (
  tabs: readonly T[], id: string, mode: 'other' | 'right', isMobile: boolean
) {
  const target = tabs.find(t => t.id === id)
  if (!target) return undefined
  if (mode === 'other') return tabs.filter(t => t.id !== id && t.batch === target.batch)
  const pane = tabsInDisplayOrder(tabs.filter(t => t.batch === target.batch), isMobile)
  return pane.slice(pane.findIndex(t => t.id === id) + 1)
}

export function selectionAfterRemoval (
  remaining: readonly CountedTab[], removedIds: readonly string[],
  { activeId, currentBatch, paneIds }: TabSelection
) {
  const removed = new Set(removedIds)
  const newest: Partial<Record<number, CountedTab>> = {}
  // Insertion order can differ from creation order. Keep the first on ties.
  for (const tab of remaining) {
    const previous = newest[tab.batch]
    if (!previous || tab.tabCount > previous.tabCount) newest[tab.batch] = tab
  }

  // Only repair missing selections. An empty pane cannot borrow another
  // pane's tab, even if keyboard focus needs to move there.
  const updates: PaneTab[] = []
  paneIds.forEach((id, batch) => {
    if (!id || removed.has(id)) updates.push({ batch, id: newest[batch]?.id || '' })
  })
  return {
    updates,
    activeRemoved: removed.has(activeId),
    nextBatch: newest[currentBatch] ? currentBatch : remaining.at(0)?.batch
  }
}
