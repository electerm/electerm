/**
 * bookmark
 */

import uid from '../common/uid.js'
import { publishWidgetEvent } from '../common/widget-tab-events.js'

export default Store => {
  Store.prototype.handleGetSerials = async function () {
    const { store } = window
    if (store.loaddingSerials) return
    store.loaddingSerials = true
    const res = await window.pre.runGlobalAsync('listSerialPorts')
      .catch(store.onError)
    if (res) {
      store.serials = res
    }
    store.loaddingSerials = false
  }
  Store.prototype.setBookmarks = function (items) {
    return window.store.setItems('bookmarks', items)
  }

  Store.prototype.openBookmarks = function (ids, panel) {
    const { store } = window
    for (const bookmarkId of ids) {
      const tabId = store.onSelectBookmark(bookmarkId)
      if (typeof tabId === 'string') {
        publishWidgetEvent('bookmarkOpen', { bookmarkId, tabId, panel })
      }
    }
  }

  Store.prototype.addSshConfigs = function (items) {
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
    let sshConfigGroup = store.bookmarkGroups.find(d => d.id === 'sshConfig')
    if (!sshConfigGroup) {
      sshConfigGroup = {
        id: 'sshConfig',
        title: 'ssh configs',
        bookmarkIds: ids
      }
      store.addBookmarkGroup(sshConfigGroup)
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
