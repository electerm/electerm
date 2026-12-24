/**
 * Resolve the bookmark a tab (or a connection error) was opened from.
 *
 * Tabs opened from a bookmark carry `from: 'bookmarks'` and `srcId`.
 * Quick connect / history / MCP / widget tabs have no source bookmark,
 * so there is nothing to edit for them.
 *
 * Dependency-free on purpose: `npm run test-unit-ci` loads this file directly.
 */
export default function getSourceBookmark (item, store) {
  if (!item || item.from !== 'bookmarks' || !item.srcId) {
    return undefined
  }
  const { bookmarksMap, bookmarks } = store || {}
  return bookmarksMap?.get(item.srcId) ||
    bookmarks?.find(d => d.id === item.srcId)
}

// Only read source identity. Status, terminal activity and focus changes
// should not invalidate a picker's counts.
export function countBookmarkTabs (tabs) {
  const counts = new Map()
  for (const tab of tabs) {
    if (tab.from !== 'bookmarks') continue
    const id = tab.srcId
    if (id != null) counts.set(id, (counts.get(id) || 0) + 1)
  }
  return counts
}
