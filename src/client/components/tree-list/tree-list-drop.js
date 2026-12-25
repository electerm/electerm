import buildMap from '../../common/build-map.js'

// An import can reference a group through more than one parent. The rendered
// tree only shows the first path, so cache the full graph checks for dragover.
export function groupDropRules (byId, id) {
  const referenced = new Set()
  for (const group of byId.values()) {
    for (const child of group.bookmarkGroupIds || []) referenced.add(child)
  }
  const blocked = new Set()
  const pending = [id]
  while (pending.length) {
    const current = pending.pop()
    if (blocked.has(current)) continue
    blocked.add(current)
    for (const child of byId.get(current)?.bookmarkGroupIds || []) {
      pending.push(child)
    }
  }
  return { blocked, referenced }
}

// Both the hover indicator and the drop use the same destination. An edge
// belongs to the target's parent, even when the source is at another depth.
export function resolveTreeDrop (source, target, fraction, defaultGroupId, rules) {
  if (!source || !Number.isFinite(fraction)) return null
  if (source.isGroup === target.isGroup && source.id === target.id) return null
  let position
  if (source.isGroup) {
    // Groups precede bookmarks in separate lists, so a bookmark cannot
    // serve as an insertion point for a group.
    if (!target.isGroup) return null
    // A shared descendant can be visible under another group. Placing the
    // source before it would move that descendant into the source on render.
    if (rules.blocked.has(target.id)) return null
    position = fraction < 1 / 3 ? 'before' : fraction > 2 / 3 ? 'after' : 'inside'
  } else {
    position = target.isGroup ? 'inside' : fraction > 0.5 ? 'after' : 'before'
  }

  const parentId = position === 'inside' ? target.id : target.ownerId
  if (source.isGroup) {
    if (parentId != null) {
      if (source.id === defaultGroupId || rules.blocked.has(parentId)) return null
    } else if (target.id !== defaultGroupId && rules.referenced.has(target.id)) {
      // The tree appends a root to recover an otherwise unreachable cycle.
      // Its position isn't controlled by the saved root order.
      return null
    }
  }
  return { source, target, position, parentId }
}

// Root order lives in bookmarkGroups. All other orders live in the owning
// group's ID arrays. Validate both ends before changing either list.
export function applyTreeDrop (groups, drop) {
  const { source, target, position, parentId } = drop
  const key = source.isGroup ? 'bookmarkGroupIds' : 'bookmarkIds'
  const byId = buildMap(groups)
  const from = byId.get(source.ownerId)
  const parent = byId.get(parentId)
  if (source.ownerId != null && !from?.[key]?.includes(source.id)) return false
  if (parentId != null && !parent) return false
  if (source.isGroup) {
    if (!byId.has(source.id) || !byId.has(target.id)) return false
  } else if (!from || !parent) {
    return false
  }

  if (!parent) {
    const targetIndex = groups.findIndex(g => g.id === target.id)
    const index = position === 'after' ? targetIndex + 1 : targetIndex
    const sourceIndex = groups.findIndex(g => g.id === source.id)
    const [group] = groups.splice(sourceIndex, 1)
    group.level = 1
    groups.splice(sourceIndex < index ? index - 1 : index, 0, group)
  } else {
    if (position !== 'inside' && !parent[key]?.includes(target.id)) return false
    if (!parent[key]) parent[key] = []
    if (source.isGroup) byId.get(source.id).level = 2
  }

  // Remove all incoming references to the moved item, including hidden
  // duplicates. Mutate in place so the store observes same-list reorders.
  for (const group of groups) {
    const ids = group[key]
    if (!ids) continue
    for (let i = ids.length - 1; i >= 0; i--) {
      if (ids[i] === source.id) ids.splice(i, 1)
    }
  }
  if (parent) {
    const ids = parent[key]
    if (position === 'inside') {
      ids.push(source.id)
    } else {
      const index = ids.indexOf(target.id)
      ids.splice(position === 'after' ? index + 1 : index, 0, source.id)
    }
  }
  return true
}
