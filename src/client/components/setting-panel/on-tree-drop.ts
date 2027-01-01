/**
 * Handle category drag/drop in settings trees.
 */

import { defaultBookmarkGroupId } from '../../common/constants/bookmark.ts'
import { isEqual, remove } from 'lodash-es'
import copy from 'json-deep-copy'
import { action as manateAction, type writeEmitter } from '@electerm/manate'
import type { BookmarkId, StoredBookmarkGroup } from '../../store/init-state'

const action: typeof writeEmitter.action = manateAction

interface TreeNode {
  key: BookmarkId
  pos: string
}

interface TreeDrop {
  dropToGap: boolean
  dragNode: TreeNode
  node: TreeNode
  dropPosition: number
}

// The store can still contain placeholders during profile initialization.
function isGroup (value: StoredBookmarkGroup | string): value is StoredBookmarkGroup {
  return typeof value !== 'string'
}

export default action((info: TreeDrop, props?: unknown) => {
  const { dropToGap, dragNode, node, dropPosition } = info
  const fromId = dragNode.key
  const toId = node.key
  const fromPoses = dragNode.pos.split('-').map(Number)
  const toPoses = node.pos.split('-').map(Number)
  const isSameLevel = fromPoses.length === toPoses.length
  const isSameCat = dropToGap && isEqual(fromPoses.slice(0, -1), toPoses.slice(0, -1))
  const { bookmarks, bookmarkGroups } = window.store
  const groupById = (id: BookmarkId) => bookmarkGroups.find(
    (group): group is StoredBookmarkGroup => isGroup(group) && group.id === id
  )
  const fromLeaf = bookmarks.some(d => d.id === fromId)
  const from = fromLeaf ? undefined : groupById(fromId)
  const toLeaf = bookmarks.some(d => d.id === toId)
  const to = toLeaf ? undefined : groupById(toId)
  if ((!fromLeaf && !from) || (!toLeaf && !to)) return

  // The default category stays at the root. A parent with children
  // cannot itself be nested, and bookmarks must have a category.
  if (fromId === defaultBookmarkGroupId && (!isSameLevel || !dropToGap)) return
  if (from && !dropToGap && from.bookmarkGroupIds?.length) return
  if (from && toPoses.length > 2) return
  if (fromLeaf && dropToGap && (toPoses.length <= 2 || !toLeaf)) return

  const parent = (id: BookmarkId, leaf: boolean) => bookmarkGroups.find(
    (group): group is StoredBookmarkGroup => isGroup(group) &&
      !!(leaf ? group.bookmarkIds : group.bookmarkGroupIds)?.includes(id)
  )
  const fromGroup = fromPoses.length > 2 ? parent(fromId, fromLeaf) : undefined
  const toFirstLevel = toPoses.length === 2 && dropToGap
  const toGroup = toFirstLevel ? undefined : dropToGap || toLeaf ? parent(toId, toLeaf) : to
  if (!toFirstLevel && !toGroup) return

  // Calculate the slot against the original list, before removing the
  // source. Moving within a list shifts later slots back by one.
  const before = dropPosition < toPoses[toPoses.length - 1]
  let nodeIndex: number
  if (toGroup) {
    const pool = (toLeaf ? toGroup.bookmarkIds : toGroup.bookmarkGroupIds) || []
    nodeIndex = dropToGap ? pool.indexOf(toId) : pool.length
  } else {
    nodeIndex = bookmarkGroups.findIndex(d => isGroup(d) && d.id === toId)
  }
  if (dropToGap) nodeIndex += before ? (fromLeaf ? -1 : 0) : 1
  nodeIndex = Math.max(nodeIndex, 0)

  if (toFirstLevel && from) {
    const fromIndex = bookmarkGroups.findIndex(d => isGroup(d) && d.id === fromId)
    from.level = 1
    const moved: StoredBookmarkGroup = copy(from)
    bookmarkGroups.splice(fromIndex, 1)
    bookmarkGroups.splice(nodeIndex > fromIndex ? nodeIndex - 1 : nodeIndex, 0, moved)
    if (fromGroup?.bookmarkGroupIds) remove(fromGroup.bookmarkGroupIds, d => d === fromId)
    return
  }
  if (!toGroup) return
  if (from) from.level = 2
  const previous = fromLeaf ? fromGroup?.bookmarkIds : fromGroup?.bookmarkGroupIds
  if (previous) {
    if (isSameCat && previous.indexOf(fromId) < nodeIndex) nodeIndex--
    remove(previous, id => id === fromId)
  }
  const next = fromLeaf ? toGroup.bookmarkIds : (toGroup.bookmarkGroupIds ??= [])
  next.splice(nodeIndex, 0, fromId)
})
