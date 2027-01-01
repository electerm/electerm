/**
 * Resolve the bookmark a tab (or a connection error) was opened from.
 *
 * Tabs opened from a bookmark carry `from: 'bookmarks'` and `srcId`.
 * Quick connect / history / MCP / widget tabs have no source bookmark,
 * so there is nothing to edit for them.
 *
 * Dependency-free on purpose: `npm run test-unit-ci` loads this file directly.
 */
import type { DataId, Identified } from './bookmark-types'

interface Source {
  from?: string
  srcId?: DataId | null
}

interface BookmarkStore<T> {
  bookmarksMap?: ReadonlyMap<DataId, T>
  bookmarks?: readonly T[]
}

export default function getSourceBookmark<T extends Identified, Item extends Source> (
  item?: Item | null,
  store?: BookmarkStore<T> | null
) {
  if (!item || item.from !== 'bookmarks' || !item.srcId) {
    return undefined
  }
  const { bookmarksMap, bookmarks } = store || {}
  return bookmarksMap?.get(item.srcId) ||
    bookmarks?.find(d => d.id === item.srcId)
}

// Only read source identity. Status, terminal activity and focus changes
// should not invalidate a picker's counts.
export function countBookmarkTabs<T extends Source> (tabs: readonly T[]) {
  const counts = new Map<DataId, number>()
  for (const tab of tabs) {
    if (tab.from !== 'bookmarks') continue
    const id = tab.srcId
    if (id != null) counts.set(id, (counts.get(id) || 0) + 1)
  }
  return counts
}
