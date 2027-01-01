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

export default function formatBookmarkGroups<T extends BookmarkGroup, WithMap extends boolean = false> (
  bookmarkGroups: readonly (T | string)[] = [],
  disabledId: DataId | null = '',
  returnMap?: WithMap,
  currentParentId: DataId | null = ''
) {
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
  const result: GroupNode[] | TreeWithMap<T> = returnMap ? [tree, buildMap(groups)] : tree
  return result as WithMap extends true ? TreeWithMap<T> : GroupNode[]
}
