/**
 * find bookmark group id for bookmark id
 */

import { defaultBookmarkGroupId } from './constants/bookmark.js'
import type { DataId, Identified } from './bookmark-types'

export default <T extends Identified & { bookmarkIds: readonly DataId[] }> (bookmarkGroups: readonly T[], id: DataId) => {
  const obj = bookmarkGroups.find(bg => {
    return bg.bookmarkIds.includes(id)
  })
  return obj ? obj.id : defaultBookmarkGroupId
}
