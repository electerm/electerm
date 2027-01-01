import { mapBookmarkGroupTree } from '../../common/bookmark-group-tree.ts'
import {
  parseSearchKeywords,
  hasSearchKeywords,
  matchesSearchKeywords
} from '../../common/search-keywords.ts'
import type { Bookmark, BookmarkId, StoredBookmarkGroup } from '../../store/init-state'

interface RowBase {
  key: string
  parentId: string
  depth: number
  path: readonly string[]
}

export interface TreeGroupRow extends RowBase {
  isGroup: true
  item: StoredBookmarkGroup & { description?: string }
  ownerId?: BookmarkId
  hasChildren: boolean
  descendantCount?: number
}

export interface TreeBookmarkRow extends RowBase {
  isGroup: false
  item: Bookmark & { description?: string, level?: number, color?: string, icon?: string }
  ownerId: BookmarkId
}

export type TreeRow = TreeGroupRow | TreeBookmarkRow

export type TreeRowItem = Pick<TreeGroupRow, 'isGroup' | 'item'> | Pick<TreeBookmarkRow, 'isGroup' | 'item'>

interface GroupNode {
  group: StoredBookmarkGroup
  children: GroupNode[]
}

type SortDirection = 'asc' | 'desc' | null

interface TreeOptions {
  bookmarkGroups: readonly (StoredBookmarkGroup | string)[]
  defaultBookmarkGroupId?: BookmarkId
  getBookmarkTitle: (item: Bookmark) => string
  bookmarksMap: ReadonlyMap<BookmarkId, Bookmark>
  expandedKeys?: readonly BookmarkId[]
  keyword?: string
  sortTitle?: SortDirection
  sortHost?: SortDirection
}

// Prefix the row kind so numeric IDs cannot collide with arbitrary text IDs
// in keyboard navigation, click selection or React's virtual list keys.
export function getRowKey (id: BookmarkId | undefined, isGroup: boolean) {
  const kind = isGroup ? 'group' : 'bookmark'
  return typeof id === 'number' ? `numeric-${kind}:${id}` : `${kind}:${id}`
}

function bookmarkCompare (
  a: BookmarkId,
  b: BookmarkId,
  bookmarksMap: TreeOptions['bookmarksMap'],
  sortTitle?: SortDirection,
  sortHost?: SortDirection
) {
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
  bookmarkGroups = [],
  defaultBookmarkGroupId,
  getBookmarkTitle,
  bookmarksMap,
  expandedKeys,
  keyword,
  sortTitle,
  sortHost
}: TreeOptions) {
  const rows: TreeRow[] = []
  const matchedRowKeys: string[] = []
  const visitedBookmarkIds = new Set<BookmarkId>()
  const expandedKeySet = new Set(expandedKeys || [])
  const parsedKeyword = parseSearchKeywords(keyword)
  const hasFilter = hasSearchKeywords(parsedKeyword)
  const bookmarkMatchCache = new Map<BookmarkId, boolean>()

  const bookmarkMatches = (bookmarkId: BookmarkId) => {
    const cached = bookmarkMatchCache.get(bookmarkId)
    if (cached !== undefined) return cached
    const item = bookmarksMap.get(bookmarkId)
    const matched = Boolean(
      item &&
      (!hasFilter ||
        matchesSearchKeywords(
          `${getBookmarkTitle(item)} ${item.description || ''}`,
          parsedKeyword
        ))
    )
    bookmarkMatchCache.set(bookmarkId, matched)
    return matched
  }

  // Place shared groups before applying expansion or search, so collapsing
  // one branch cannot move a group into another branch's Open all selection.
  const groups = bookmarkGroups.every(group => typeof group !== 'string')
    ? bookmarkGroups
    : bookmarkGroups.filter(group => typeof group !== 'string')
  const rootGroups = mapBookmarkGroupTree<StoredBookmarkGroup, GroupNode>(groups, {
    alwaysRootIds: defaultBookmarkGroupId === undefined ? [] : [defaultBookmarkGroupId],
    mapGroup (group, children) {
      if (hasFilter && !children.length && !(group.bookmarkIds || []).some(bookmarkMatches)) {
        return null
      }
      return { group, children }
    }
  })

  // `path` is the ancestor group titles (not including the row itself): the row
  // tooltip shows it, which is what keeps a capped indent readable — a row at
  // the indent ceiling looks like a sibling of the level above it, the tooltip
  // still says where it actually lives.
  const visitGroup = ({ group, children }: GroupNode, parent?: TreeGroupRow, path: readonly string[] = []) => {
    const groupPath = group.title ? [...path, group.title] : path

    const index = rows.length
    const depth = (parent?.depth || 0) + 1
    const row: TreeGroupRow = {
      key: getRowKey(group.id, true),
      item: group,
      isGroup: true,
      hasChildren: Boolean(children.length || group.bookmarkIds?.length),
      ownerId: parent?.item.id,
      parentId: parent ? parent.parentId + '#' + parent.item.id : '',
      depth,
      path
    }
    rows.push(row)

    if (!hasFilter && !expandedKeySet.has(group.id)) {
      return
    }

    const nextParentId = row.parentId + '#' + group.id

    for (const child of children) {
      visitGroup(child, row, groupPath)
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
      if (!item || (hasFilter && !bookmarkMatches(bookmarkId))) {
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

  return {
    rows,
    matchedRowKeys
  }
}
