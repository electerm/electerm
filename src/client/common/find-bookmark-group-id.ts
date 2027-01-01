/**
 * Find and update a bookmark’s group membership.
 */

import { uniq } from 'lodash-es'
import type { StoredBookmarkGroup } from '../store/init-state'
import { defaultBookmarkGroupId } from './constants/bookmark.ts'
import type { DataId, Identified } from './bookmark-types'

export default <T extends Identified & { bookmarkIds: readonly DataId[] }> (bookmarkGroups: readonly (T | string)[], id: DataId) => {
  const obj = bookmarkGroups.find((bg): bg is T =>
    typeof bg !== 'string' && bg.bookmarkIds.includes(id))
  return obj ? obj.id : defaultBookmarkGroupId
}

// Only replace membership arrays that change. Replacing every array makes
// unrelated tree rows and profile watchers process the same bookmark edit.
export function assignBookmarkGroup (
  groups: StoredBookmarkGroup[],
  bookmarkId: DataId,
  categoryId: DataId | undefined,
  createDefault: () => StoredBookmarkGroup
) {
  const target = groups.findIndex(group => group.id === categoryId)
  const index = target < 0
    ? groups.findIndex(group => group.id === defaultBookmarkGroupId)
    : target

  // A peer may have cleared all folders before the editor opened. Populate
  // the new default before publishing it so observers see the membership.
  const selected = index < 0 ? createDefault() : groups[index]
  const ids = uniq(selected.bookmarkIds)
  const added = !ids.includes(bookmarkId)
  if (added) ids.unshift(bookmarkId)
  if (added || ids.length !== selected.bookmarkIds.length) {
    selected.bookmarkIds = ids
  }
  groups.forEach((group, i) => {
    if (i === index || !group.bookmarkIds.includes(bookmarkId)) return
    group.bookmarkIds = group.bookmarkIds.filter(id => id !== bookmarkId)
  })
  if (index < 0) groups.push(selected)
}
