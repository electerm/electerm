/**
 * bookmark group tree layout
 *
 * A group is a root when no other group references it from `bookmarkGroupIds`.
 * That is the only reliable signal: `level` is optional — groups imported from
 * other clients often carry no `level` at all — and it goes stale as soon as a
 * group is dragged in or out of a parent. Deriving roots from the parent
 * references keeps the sidebar tree and every group picker agreeing on the same
 * shape, so a nested group can never be rendered both as a root and as a child.
 */

import buildMap from './build-map.ts'
import type { BookmarkGroup, DataId, Identified } from './bookmark-types'

// is `group` part of a cycle (a group reachable from itself by following child
// references)? Used only to pick where to break a cycle that has no root.
function isOnCycle (group: BookmarkGroup, byId: ReadonlyMap<DataId, BookmarkGroup>) {
  const seen = new Set<DataId>()
  const stack = [...(group.bookmarkGroupIds || [])]
  while (stack.length) {
    const id = stack.pop()!
    if (id === group.id) {
      return true
    }
    if (seen.has(id)) {
      continue
    }
    seen.add(id)
    stack.push(...(byId.get(id)?.bookmarkGroupIds || []))
  }
  return false
}

/**
 * Root groups, in the order the user arranged them.
 *
 * Groups no root can reach — a stray group whose parent is gone, or a cycle
 * between groups — are promoted to roots rather than dropped, so nothing
 * silently disappears from the UI. The outermost member of each such cluster is
 * the one promoted, which keeps the rest of the cluster nested under it instead
 * of flattening it.
 *
 * `alwaysRootIds` names groups that stay at the top level even when something
 * references them (the `default` group).
 */
export function getRootBookmarkGroups<T extends BookmarkGroup> (
  bookmarkGroups: readonly T[] = [],
  alwaysRootIds: readonly DataId[] = []
) {
  const always = new Set(alwaysRootIds)
  const byId = buildMap(bookmarkGroups)
  const childIds = new Set<DataId>()
  for (const group of bookmarkGroups) {
    for (const id of group.bookmarkGroupIds || []) {
      childIds.add(id)
    }
  }

  const roots = bookmarkGroups.filter(group =>
    always.has(group.id) || !childIds.has(group.id)
  )

  const reachable = new Set<DataId>()
  const markReachable = (root: T) => {
    const stack: (T | undefined)[] = [root]
    while (stack.length) {
      const group = stack.pop()
      if (!group || reachable.has(group.id)) continue
      reachable.add(group.id)
      for (const id of group.bookmarkGroupIds || []) {
        stack.push(byId.get(id))
      }
    }
  }
  for (const group of roots) {
    markReachable(group)
  }

  let pending = bookmarkGroups.filter(group => !reachable.has(group.id))
  while (pending.length) {
    const pendingIds = new Set(pending.map(group => group.id))
    const inner = new Set<DataId>()
    for (const group of pending) {
      for (const id of group.bookmarkGroupIds || []) {
        if (pendingIds.has(id)) {
          inner.add(id)
        }
      }
    }
    const outermost = pending.filter(group => !inner.has(group.id))
    // nothing outermost means every remaining group sits in a cycle: break it
    const promote = outermost.length
      ? outermost
      : [pending.find(group => isOnCycle(group, byId)) || pending[0]]
    for (const group of promote) {
      roots.push(group)
      markReachable(group)
    }
    pending = bookmarkGroups.filter(group => !reachable.has(group.id))
  }

  return roots
}

type Mapped<Node> = Node | null | undefined | false

interface TreeMapper<T, Child, Node> {
  mapGroup: (group: T, children: Child[]) => Mapped<Node>
  mapBookmark?: (id: DataId, index: number, ids: readonly DataId[]) => Mapped<NoInfer<Child>>
  alwaysRootIds?: readonly DataId[]
}

interface Frame<T, Node> {
  group: T | undefined
  output: Node[]
  children?: Node[]
}

/**
 * Walk the group tree, building each consumer's own node shape.
 *
 * `mapGroup(group, childNodes)` runs after the children are built, so a consumer
 * can drop a group based on what it ended up containing (search filtering, or
 * "only categories that hold bookmarks"). `mapBookmark(id)` is optional and lets
 * a picker interleave bookmark leaves with child groups.
 *
 * Every group is placed exactly once, so the nodes are safe to use as React and
 * antd keys.
 */
export function mapBookmarkGroupTree<T extends BookmarkGroup, Child, Node extends Child = Child> (
  ...[bookmarkGroups = [], options]: [] | [readonly T[] | undefined, TreeMapper<T, Child, Node>]
) {
  const { mapGroup, mapBookmark, alwaysRootIds = [] } = options || {}
  const byId = buildMap(bookmarkGroups)
  const placed = new Set<DataId>()
  const always = new Set(alwaysRootIds)
  const result: Node[] = []
  // Even collapsed branches participate in placement. Use an explicit stack
  // so a deep import cannot exhaust the call stack while opening the sidebar.
  const stack: Frame<T, Child>[] = getRootBookmarkGroups(bookmarkGroups, alwaysRootIds)
    .map(group => ({ group, output: result })).reverse()
  while (stack.length) {
    const { group, output, children } = stack.pop()!
    if (!group) continue
    if (children) {
      // Returning from the children: append bookmark leaves, then map the parent.
      if (mapBookmark) {
        for (const leaf of (group.bookmarkIds || []).map(mapBookmark)) {
          if (leaf) children.push(leaf)
        }
      }
      const node = mapGroup!(group, children)
      if (node) output.push(node)
      continue
    }
    if (placed.has(group.id)) continue
    placed.add(group.id)
    const childNodes: Child[] = []
    stack.push({ group, output, children: childNodes })
    const ids = group.bookmarkGroupIds || []
    for (let i = ids.length - 1; i >= 0; i--) {
      if (!always.has(ids[i])) stack.push({ group: byId.get(ids[i]), output: childNodes })
    }
  }
  return result
}

/**
 * Place groups from the roots in tree order. Starting at the selection would
 * let a cycle lead back to an ancestor and open its other branches too.
 * Collect only within the selection, keeping the first occurrence of each id.
 */
export function getGroupBookmarkIds<T extends BookmarkGroup, Selected extends Identified> (
  bookmarkGroups: readonly T[] = [],
  selected?: Selected | null,
  alwaysRootIds: readonly DataId[] = []
) {
  interface Subtree {
    group: T
    children: Subtree[]
  }
  let subtree: Subtree | undefined
  mapBookmarkGroupTree<T, Subtree>(bookmarkGroups, {
    alwaysRootIds,
    mapGroup (group, children) {
      const node = { group, children }
      if (group.id === selected?.id) subtree = node
      return node
    }
  })
  const ids = new Set<DataId>()
  const stack: Subtree[] = subtree ? [subtree] : []
  while (stack.length) {
    const { group, children } = stack.pop()!
    for (const id of group.bookmarkIds || []) ids.add(id)
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
  }
  return [...ids]
}

/**
 * The group that owns `groupId`, or undefined when it is a root. Replaces the
 * old "is this group a level 2?" checks, which misread level-less imports.
 */
export function findBookmarkGroupParent<T extends BookmarkGroup> (bookmarkGroups: readonly T[] = [], groupId: DataId) {
  return bookmarkGroups.find(group =>
    (group.bookmarkGroupIds || []).includes(groupId)
  )
}
