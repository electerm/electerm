/**
 * bookmark
 */

import uid from '../common/uid.ts'
import { publishWidgetEvent } from '../common/widget-tab-events.ts'
import type { Endpoint } from '../models/profile'
import type { BookmarkId, StoredBookmarkGroup, StoreState } from './init-state'

export interface BookmarkPanel {
  id: string
  type: string
}

export default {
  async handleGetSerials () {
    const { store } = window
    if (store.loaddingSerials) return
    store.loaddingSerials = true
    try {
      const res = await window.pre.runGlobalAsync('listSerialPorts')
      if (res) store.serials = res
    } catch (err) {
      store.onError(err)
    } finally {
      store.loaddingSerials = false
    }
  },

  setBookmarks (items: StoreState['bookmarks']): void {
    return window.store.setItems('bookmarks', items)
  },

  openBookmarks (ids: readonly BookmarkId[], panel?: BookmarkPanel) {
    const { store } = window
    for (const bookmarkId of ids) {
      const tabId = store.onSelectBookmark(bookmarkId)
      if (typeof tabId === 'string') {
        publishWidgetEvent('bookmarkOpen', { bookmarkId, tabId, panel })
      }
    }
  },

  addSshConfigs (items: readonly Endpoint[]): void {
    const { store } = window

    // OpenSSH imports create new bookmarks. The editable preview must not
    // supply either the group membership ID or the database key.
    const bookmarksToAdd = items.map(({ id, _id, ...config }) => {
      return {
        term: 'xterm-256color',
        id: uid(),
        type: 'ssh',
        color: '#0088cc',
        ...config
      }
    })
    const ids = bookmarksToAdd.map(d => d.id)
    const sshConfigGroup = store.bookmarkGroups.find((group): group is StoredBookmarkGroup =>
      typeof group !== 'string' && group.id === 'sshConfig'
    )
    if (!sshConfigGroup) {
      store.addBookmarkGroup({
        id: 'sshConfig',
        title: 'ssh configs',
        bookmarkIds: ids,
        bookmarkGroupIds: []
      })
    } else {
      store.editItem('sshConfig', {
        bookmarkIds: [
          ...ids,
          ...(sshConfigGroup.bookmarkIds || [])
        ]
      }, 'bookmarkGroups')
    }
    return store.addItems(bookmarksToAdd, 'bookmarks')
  }
}
