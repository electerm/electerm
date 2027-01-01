/**
 * find bookmark group id for bookmark id
 */

import { defaultBookmarkGroupId } from './constants/bookmark.ts'
import type { DataId, Identified } from './bookmark-types'

export default <T extends Identified & { bookmarkIds: readonly DataId[] }> (bookmarkGroups: readonly (T | string)[], id: DataId) => {
  const obj = bookmarkGroups.find((bg): bg is T =>
    typeof bg !== 'string' && bg.bookmarkIds.includes(id))
  return obj ? obj.id : defaultBookmarkGroupId
}
