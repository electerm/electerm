import { getRootBookmarkGroups, findBookmarkGroupParent } from '../../common/bookmark-group-tree.js'
import buildMap from '../../common/build-map.js'
import { groupDropRules } from './tree-list-drop.js'

export function groupOptions (groups, id, rootId) {
  const byId = buildMap(groups)
  const blocked = id == null ? new Set() : groupDropRules(byId, id).blocked
  const result = []
  const seen = new Set()
  function walk (group, path) {
    if (!group || seen.has(group.id) || blocked.has(group.id)) return
    seen.add(group.id)
    const chain = [...path, group]
    result.push({ value: group.id, label: chain.map(g => g.title).join(' / '), chain })
    for (const child of group.bookmarkGroupIds || []) walk(byId.get(child), chain)
  }
  for (const root of getRootBookmarkGroups(groups, [rootId])) walk(root, [])
  return result
}

// Resolve the destination again at submit time: a sync may have changed the tree.
export function saveGroup (groups, draft, rootId) {
  const { id, creating, parentId, title, icon, color } = draft
  const existing = groups.find(g => g.id === id)
  const parent = groups.find(g => g.id === parentId)
  if (creating === !!existing || !title.trim()) return 'invalid'
  if (parentId != null && (!parent || id === rootId ||
    groupDropRules(buildMap(groups), id).blocked.has(parentId))) return 'invalid'
  const oldParent = findBookmarkGroupParent(groups, id)
  const moved = (oldParent?.id ?? null) !== parentId
  if (creating || moved || title !== existing.title) {
    const siblings = parent ? (parent.bookmarkGroupIds || []) : getRootBookmarkGroups(groups, [rootId]).map(g => g.id)
    const ids = new Set(siblings)
    if (groups.some(g => ids.has(g.id) && g.id !== id && g.title === title.trim())) return 'duplicate'
  }
  const group = existing || { id, bookmarkIds: [] }
  group.title = title.trim()
  if (color) group.color = color
  else delete group.color
  if (icon) group.icon = icon
  else delete group.icon
  if (moved || creating) {
    for (const owner of groups) {
      if (owner.bookmarkGroupIds?.includes(id)) {
        owner.bookmarkGroupIds = owner.bookmarkGroupIds.filter(key => key !== id)
      }
    }
    group.level = parent ? 2 : 1
    if (parent) parent.bookmarkGroupIds = [...(parent.bookmarkGroupIds || []), id]
  }
  if (creating) groups.unshift(group)
}
