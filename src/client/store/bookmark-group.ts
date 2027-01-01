/**
 * bookmark group functions
 */

import { action as manateAction, type writeEmitter } from '@electerm/manate'
import { defaultBookmarkGroupId } from '../common/constants/bookmark.ts'
import { settingMap } from '../common/constants/settings.ts'
import { findBookmarkGroupParent, getGroupBookmarkIds } from '../common/bookmark-group-tree.ts'
import type { Identified } from '../common/bookmark-types'
import type { BookmarkPanel } from './bookmark'
import type { BookmarkGroup, BookmarkId, StoreState } from './init-state'

const action: typeof writeEmitter.action = manateAction

// Older backups and the new category form may omit either membership list.
interface GroupInput extends Omit<BookmarkGroup, 'bookmarkIds' | 'bookmarkGroupIds'> {
  bookmarkIds?: BookmarkId[] | null
  bookmarkGroupIds?: BookmarkId[] | null
}

interface BookmarkData {
  bookmarks: readonly Identified[]
  bookmarkGroups: (GroupInput | string)[]
}

function normalizeGroup (group: GroupInput): asserts group is BookmarkGroup {
  group.bookmarkIds ??= []
  group.bookmarkGroupIds ??= []
}

function appendDefaultGroup (groups: GroupInput[]) {
  const group = window.store.createDefaultBookmarkGroup()
  groups.push(group)
  return group
}

function normalizeGroups (groups: GroupInput[]): asserts groups is BookmarkGroup[] {
  let hasDefault = false
  for (const group of groups) {
    if (group.id === defaultBookmarkGroupId) hasDefault = true
    normalizeGroup(group)
  }
  if (!hasDefault) appendDefaultGroup(groups)
}

function mergeIds (existing: BookmarkId[], additions: Iterable<BookmarkId>) {
  const merged = new Set(existing)
  for (const id of additions) merged.add(id)
  return [...merged]
}

export default {
  createDefaultBookmarkGroup (): BookmarkGroup {
    return {
      id: defaultBookmarkGroupId,
      title: window.translate(defaultBookmarkGroupId),
      color: '#0088cc',
      bookmarkIds: [],
      bookmarkGroupIds: []
    }
  },

  // A partial backup can omit the entire table. Keep the non-deletable
  // destination available to all editors before publishing a replacement.
  prepareBookmarkGroups (groups: GroupInput[]) {
    normalizeGroups(groups)
    return groups
  },

  getBookmarkGroupsTotal (): StoreState['bookmarkGroups'] {
    return window.store.bookmarkGroups
  },

  setBookmarkGroups (items: StoreState['bookmarkGroups']): void {
    return window.store.setItems('bookmarkGroups', items)
  },

  async addBookmarkGroup (group: GroupInput) {
    normalizeGroup(group)
    window.store.addItem(group, settingMap.bookmarkGroups)
  },

  editBookmarkGroup (id: BookmarkId, updates: Partial<BookmarkGroup>) {
    window.store.editItem(id, updates, settingMap.bookmarkGroups)
  },

  openAllBookmarkInCategory (item: Identified, panel?: BookmarkPanel) {
    const { store } = window
    const groups = store.bookmarkGroups.filter(group => typeof group !== 'string')
    const ids = getGroupBookmarkIds(groups, item, [defaultBookmarkGroupId])
    store.openBookmarks(ids, panel)
  },

  delBookmarkGroup: action(function ({ id }: Identified) {
    if (id === defaultBookmarkGroupId) return
    const { store } = window
    const { bookmarkGroups } = store
    if (!bookmarkGroups.every(group => typeof group !== 'string')) return
    const group = bookmarkGroups.find(g => g.id === id)
    if (!group) return

    // Imported groups may have no level. Follow the parent's reference to
    // keep nested bookmarks and children in their actual branch.
    const parent = findBookmarkGroupParent(bookmarkGroups, id) ||
      bookmarkGroups.find(g => g.id === defaultBookmarkGroupId) ||
      appendDefaultGroup(bookmarkGroups)
    normalizeGroup(parent)
    if (group.bookmarkIds?.length) {
      parent.bookmarkIds = mergeIds(parent.bookmarkIds, group.bookmarkIds)
    }
    if (group.bookmarkGroupIds?.length) {
      parent.bookmarkGroupIds = mergeIds(parent.bookmarkGroupIds, group.bookmarkGroupIds)
    }

    // Unlink the group in the same action as the transfer and deletion.
    store.delItems([id], settingMap.bookmarkGroups)
    if (id === store.currentBookmarkGroupId) {
      store.currentBookmarkGroupId = parent.id
    }
  }),

  fixBookmarkGroups (data?: BookmarkData): void {
    const { bookmarks, bookmarkGroups }: BookmarkData = data ?? window.store
    // The initial serialized placeholder is replaced on profile load.
    if (!bookmarkGroups.every(group => typeof group !== 'string')) return
    const bookmarkIds = new Set<BookmarkId>()
    for (const bookmark of bookmarks) bookmarkIds.add(bookmark.id)
    const groupIds = new Set<BookmarkId>()
    const strayGroupIds = new Set<BookmarkId>()
    let defaultGroup: GroupInput | undefined
    for (const group of bookmarkGroups) {
      groupIds.add(group.id)
      if (group.id === defaultBookmarkGroupId) defaultGroup = group
      else if (group.level === 2) strayGroupIds.add(group.id)
    }

    // The live default is prepared before startup. Its absence can mean a
    // backup replacement is between batches, with the real group still to come.
    if (!defaultGroup && !data) return

    // Removing assigned IDs during filtering leaves orphans in collection
    // order, without repeatedly copying all previously visited memberships.
    const strayBookmarkIds = new Set(bookmarkIds)
    for (const group of bookmarkGroups) {
      group.bookmarkIds = (group.bookmarkIds || []).filter(id => {
        strayBookmarkIds.delete(id)
        return bookmarkIds.has(id)
      })
      group.bookmarkGroupIds = (group.bookmarkGroupIds || []).filter(id => {
        if (id === group.id) return false
        strayGroupIds.delete(id)
        return groupIds.has(id)
      })
    }

    if (!strayBookmarkIds.size && !strayGroupIds.size) return
    defaultGroup ??= appendDefaultGroup(bookmarkGroups)
    normalizeGroup(defaultGroup)
    if (strayBookmarkIds.size) {
      defaultGroup.bookmarkIds = mergeIds(defaultGroup.bookmarkIds, strayBookmarkIds)
    }
    if (strayGroupIds.size) {
      defaultGroup.bookmarkGroupIds = mergeIds(defaultGroup.bookmarkGroupIds, strayGroupIds)
    }
  }
}
