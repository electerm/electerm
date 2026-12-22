import createName from '../../common/create-title'
import { defaultBookmarkGroupId } from '../../common/constants'
import { getRootBookmarkGroups } from '../../common/bookmark-group-tree.js'
import {
  parseSearchKeywords,
  hasSearchKeywords,
  matchesSearchKeywords
} from '../../common/search-keywords.js'

// the row identity the list navigates by, kept here so the keyboard cursor and
// the click handler below agree on it
export function getRowKey (id, isGroup) {
  return `${isGroup ? 'group' : 'bookmark'}:${id}`
}

function bookmarkCompare (a, b, bookmarksMap, sortTitle, sortHost) {
  const itemA = bookmarksMap.get(a)
  const itemB = bookmarksMap.get(b)
  if (!itemA || !itemB) {
    return 0
  }

  if (sortTitle) {
    const cmp = (itemA.title || '').localeCompare(itemB.title || '')
    if (cmp !== 0) {
      return sortTitle === 'asc' ? cmp : -cmp
    }
  }

  if (sortHost) {
    const cmp = (itemA.host || '').localeCompare(itemB.host || '')
    if (cmp !== 0) {
      return sortHost === 'asc' ? cmp : -cmp
    }
  }

  return 0
}

export function buildVisibleTreeRows ({
  bookmarkGroups,
  bookmarkGroupTree,
  bookmarksMap,
  expandedKeys,
  keyword,
  sortTitle,
  sortHost,
  filterIds,
  recent,
  workspace
}) {
  const groupTree = bookmarkGroupTree || new Map()
  const getGroup = id => groupTree instanceof Map
    ? groupTree.get(id)
    : groupTree[id]
  const rows = []
  const matchedRowKeys = []
  const groups = bookmarkGroups || []
  const visitedGroupIds = new Set()
  const visitedBookmarkIds = new Set()
  const expandedKeySet = new Set(expandedKeys || [])
  const parsedKeyword = parseSearchKeywords(keyword)
  const hasFilter = hasSearchKeywords(parsedKeyword)
  // store.config returns a deep copy. Share one snapshot for this search.
  const titleConfig = hasFilter ? { ...window.store.config, onlyShowTitleInTab: false } : null
  const rootGroups = getRootBookmarkGroups(groups, [defaultBookmarkGroupId])
  const filtering = hasFilter || !!filterIds
  const counts = new Map()
  const matched = new Set()
  const seen = new Set()
  function count (group, path) {
    if (!group || seen.has(group.id)) return 0
    seen.add(group.id)
    const prefix = hasFilter && workspace ? path + ' ' + group.title : ''
    let total = 0
    for (const id of group.bookmarkGroupIds || []) total += count(getGroup(id), prefix)
    for (const id of group.bookmarkIds || []) {
      if (filterIds && !filterIds.has(id)) continue
      const item = bookmarksMap.get(id)
      if (!item || matched.has(id)) continue
      if (hasFilter && !matchesSearchKeywords(
        prefix + ' ' + createName(item, true, titleConfig) + ' ' + (item.description || ''), parsedKeyword
      )) continue
      matched.add(id)
      total++
    }
    counts.set(group.id, total)
    return total
  }
  if (workspace || filtering) {
    for (const group of rootGroups) count(group, '')
  }

  // `path` is the ancestor group titles (not including the row itself): the row
  // tooltip shows it, which is what keeps a capped indent readable — a row at
  // the indent ceiling looks like a sibling of the level above it, the tooltip
  // still says where it actually lives.
  const visitGroup = (group, parent, path = []) => {
    if (
      !group ||
      visitedGroupIds.has(group.id) ||
      (filtering && !counts.get(group.id))
    ) {
      return
    }
    visitedGroupIds.add(group.id)
    const groupPath = group.title ? [...path, group.title] : path

    const index = rows.length
    const depth = (parent?.depth || 0) + 1
    const row = {
      key: getRowKey(group.id, true),
      item: group,
      isGroup: true,
      count: counts.get(group.id),
      ownerId: parent?.item.id,
      parentId: parent ? parent.parentId + '#' + parent.item.id : '',
      depth,
      path
    }
    rows.push(row)

    if (!filtering && !expandedKeySet.has(group.id)) {
      return
    }

    const nextParentId = row.parentId + '#' + group.id

    for (const groupId of group.bookmarkGroupIds || []) {
      visitGroup(getGroup(groupId), row, groupPath)
    }

    const bookmarkIds = group.bookmarkIds || []
    const sortedIds = (sortTitle || sortHost)
      ? [...bookmarkIds].sort((a, b) => bookmarkCompare(a, b, bookmarksMap, sortTitle, sortHost))
      : bookmarkIds

    for (const bookmarkId of sortedIds) {
      if (visitedBookmarkIds.has(bookmarkId)) {
        continue
      }
      const item = bookmarksMap.get(bookmarkId)
      if (!item || (filtering && !matched.has(bookmarkId))) {
        continue
      }
      visitedBookmarkIds.add(bookmarkId)
      const key = getRowKey(item.id, false)
      rows.push({
        key,
        item,
        isGroup: false,
        ownerId: group.id,
        parentId: nextParentId,
        depth,
        path: groupPath
      })
      if (hasFilter) {
        matchedRowKeys.push(key)
      }
    }
    // A sibling dropped after an expanded group lands below its whole subtree.
    row.descendantCount = rows.length - index - 1
  }

  for (const group of rootGroups) {
    visitGroup(group)
  }

  if (recent) {
    const byId = new Map(rows.filter(row => !row.isGroup).map(row => [row.item.id, row]))
    const ordered = recent.map(id => byId.get(id)).filter(Boolean).map(row => ({ ...row, depth: 0 }))
    return { rows: ordered, matchedRowKeys: ordered.map(row => row.key), total: ordered.length }
  }
  return {
    rows,
    total: matched.size,
    matchedRowKeys
  }
}
