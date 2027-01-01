/**
 * create bookmark group tree data
 */

import buildMap from '../../../common/build-map.ts'
import { mapBookmarkGroupTree } from '../../../common/bookmark-group-tree.ts'
import type { BookmarkGroup, DataId } from '../../../common/bookmark-types'
import type { ReactNode } from 'react'

export interface GroupNode {
  key: DataId
  value: DataId
  title: ReactNode
  disabled: boolean
  children?: GroupNode[]
}

type TreeWithMap<T extends BookmarkGroup> = [GroupNode[], Map<T['id'], T>]

// The store starts with a serialized placeholder. Reuse the original rows
// once the profile is loaded so opening a picker never copies a large list.
export function loadedBookmarkGroups<T extends BookmarkGroup> (groups: readonly (T | string)[]) {
  return groups.every(group => typeof group !== 'string')
    ? groups
    : groups.filter(group => typeof group !== 'string')
}

type Groups<T extends BookmarkGroup> = readonly (T | string)[]
type GroupId = DataId | null

/* eslint-disable no-redeclare -- TypeScript overloads for the optional lookup map. */
function formatBookmarkGroups<T extends BookmarkGroup> (
  groups?: Groups<T>, disabledId?: GroupId, returnMap?: false, currentParentId?: GroupId
): GroupNode[]
function formatBookmarkGroups<T extends BookmarkGroup> (
  groups: Groups<T> | undefined, disabledId: GroupId | undefined, returnMap: true, currentParentId?: GroupId
): TreeWithMap<T>
function formatBookmarkGroups<T extends BookmarkGroup> (
  groups?: Groups<T>, disabledId?: GroupId, returnMap?: boolean, currentParentId?: GroupId
): GroupNode[] | TreeWithMap<T>
function formatBookmarkGroups<T extends BookmarkGroup> (
  /* eslint-enable no-redeclare */
  bookmarkGroups: Groups<T> = [],
  disabledId: GroupId = '',
  returnMap?: boolean,
  currentParentId: GroupId = ''
): GroupNode[] | TreeWithMap<T> {
  const groups = loadedBookmarkGroups(bookmarkGroups)
  // every group is listed, empty ones included: this tree picks a *target*
  // group, so a group holding no bookmarks is a perfectly good answer
  const tree = mapBookmarkGroupTree<T, GroupNode>(groups, {
    mapGroup: (group, children) => {
      const node: GroupNode = {
        key: group.id,
        value: group.id,
        title: group.title,
        disabled: group.id === disabledId || group.id === currentParentId
      }
      if (children.length) {
        node.children = children
      }
      return node
    }
  })
  return returnMap ? [tree, buildMap(groups)] : tree
}

export default formatBookmarkGroups
