// Both the hover indicator and the drop use the same destination. An edge
// belongs to the target's parent, even when the source is at another depth.
export function resolveTreeDrop (source, target, fraction, defaultGroupId) {
  if (!source || source.id === target.id || !Number.isFinite(fraction)) return null
  let position
  if (source.isGroup) {
    // Groups precede bookmarks in separate lists, so a bookmark cannot
    // serve as an insertion point for a group.
    if (!target.isGroup || target.parents.includes(source.id)) return null
    position = fraction < 1 / 3 ? 'before' : fraction > 2 / 3 ? 'after' : 'inside'
  } else {
    position = target.isGroup ? 'inside' : fraction > 0.5 ? 'after' : 'before'
  }

  const parentId = position === 'inside' ? target.id : target.parents.at(-1)
  if (source.isGroup && source.id === defaultGroupId && parentId) return null
  return { source, target, position, parentId }
}

// Root order lives in bookmarkGroups. All other orders live in the owning
// group's ID arrays. Validate both ends before changing either list.
export function applyTreeDrop (groups, drop) {
  const { source, target, position, parentId } = drop
  const key = source.isGroup ? 'bookmarkGroupIds' : 'bookmarkIds'
  const fromId = source.parents.at(-1)
  if (!source.isGroup && (!fromId || !parentId)) return false
  const from = fromId && groups.find(g => g.id === fromId)?.[key]
  const fromIndex = from?.indexOf(source.id) ?? -1
  if (fromId && fromIndex < 0) return false

  const groupIndex = source.isGroup ? groups.findIndex(g => g.id === source.id) : -1
  if (source.isGroup && groupIndex < 0) return false
  const parent = parentId && groups.find(g => g.id === parentId)
  if (parentId && !parent) return false

  const to = parent?.[key]
  if (fromId !== parentId && to?.includes(source.id)) return false
  let index
  if (position === 'inside') {
    index = to?.length || 0
  } else {
    index = parent
      ? to?.indexOf(target.id) ?? -1
      : groups.findIndex(g => g.id === target.id)
    if (index < 0) return false
    if (position === 'after') index++
  }

  // Mutate in place so the store observes reorders, including moves within
  // the same list where removing the source shifts the insertion point.
  if (from) {
    from.splice(fromIndex, 1)
    if (fromId === parentId && fromIndex < index) index--
  }
  if (!parent) {
    const [group] = groups.splice(groupIndex, 1)
    group.level = 1
    groups.splice(groupIndex < index ? index - 1 : index, 0, group)
  } else {
    if (source.isGroup) groups[groupIndex].level = 2
    if (!to) parent[key] = []
    parent[key].splice(index, 0, source.id)
  }
  return true
}
