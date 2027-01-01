/**
 * Switching a watcher on or off from a filter control.
 *
 * The watcher belongs to the bookmark, and the open tab only holds a copy taken
 * when the session started, so both have to be written: the bookmark for the
 * next connection (and the bookmark form), the tab for what is on screen now.
 */
import { normalizeWatcher, toggleWatcher } from '../../common/custom-watcher.ts'
import type { StoreTab } from '../../store/init-state'

export function setWatcherEnabled (tab: StoreTab | null, id: string) {
  if (!tab) {
    return
  }
  const watchers = toggleWatcher(tab.watchers, id)
  tab.watchers = watchers
  // a tab opened from history or by MCP has no bookmark behind it
  if (!tab.srcId) {
    return
  }
  // Another window may have edited or removed watchers since this tab
  // connected. Apply just the selected flag to the current bookmark.
  const toggled = watchers.find(watcher => watcher.id === id)
  const bookmark = window.store.bookmarks.find(item => item.id === tab.srcId)
  if (!toggled || !Array.isArray(bookmark?.watchers)) return
  const current = bookmark.watchers.find(watcher => normalizeWatcher(watcher)?.id === id)
  if (current) current.enabled = toggled.enabled
}
