import type { ComponentProps, MouseEvent } from 'react'
import type { Bookmark, BookmarkId, StoredBookmarkGroup } from '../../client/store/init-state'
import type { ClientStore } from '../../client/types/platform'
import type TreeListRow from '../../client/components/tree-list/tree-list-row'
import type VirtualTreeList from '../../client/components/tree-list/virtual-tree-list'
import { buildVisibleTreeRows, getRowKey } from '../../client/components/tree-list/tree-list-rows.ts'
import { applyTreeDrop, groupDropRules, resolveTreeDrop } from '../../client/components/tree-list/tree-list-drop.ts'

declare const store: ClientStore
declare const handlers: ComponentProps<typeof TreeListRow>
declare const click: MouseEvent<globalThis.HTMLElement>

const { rows, matchedRowKeys } = buildVisibleTreeRows({
  bookmarkGroups: store.bookmarkGroups,
  bookmarksMap: store.bookmarksMap,
  defaultBookmarkGroupId: 'default',
  expandedKeys: [0, '0'],
  keyword: 'server',
  getBookmarkTitle: item => item.title || item.host || '',
  sortHost: 'asc'
})
rows satisfies ComponentProps<typeof VirtualTreeList>['items']
matchedRowKeys.includes(getRowKey(0, false))

for (const row of rows) {
  // @ts-expect-error Imported descriptions are unchecked for both row kinds.
  row.item.description?.toUpperCase()
  if (row.isGroup) {
    row.item satisfies StoredBookmarkGroup
    row.hasChildren satisfies boolean
    row.descendantCount?.toFixed()
    handlers.editItem(click, row.item, true)
  } else {
    row.item satisfies Bookmark
    // @ts-expect-error Bookmark levels are metadata, unlike known group levels.
    row.item.level?.toFixed()
    // @ts-expect-error Imported icon and color values can be arbitrary JSON.
    row.item.icon?.toUpperCase()
    // @ts-expect-error Color is only declared on groups.
    row.item.color?.toUpperCase()
    row.ownerId satisfies BookmarkId
    handlers.editItem(click, row.item, false)
    handlers.duplicateItem(click, row.item)
  }
}

const rules = groupDropRules(store.bookmarkGroupTree, 0)
const drop = resolveTreeDrop(
  { id: 0, isGroup: true },
  { id: '0', isGroup: true, ownerId: 1 },
  0.2, 'default', rules
)
if (drop) {
  drop.position satisfies 'before' | 'after' | 'inside'
  applyTreeDrop(store.bookmarkGroups, drop) satisfies boolean
}
