import { createElement } from 'react'
import type { SettingsTabProps } from '../../client/components/setting-panel/setting-modal'
import BookmarkSelect from '../../client/components/sidebar/bookmark-select'
import TreeList from '../../client/components/tree-list/tree-list'
import TreeSearch, { readTreeSort, type TreeSort } from '../../client/components/tree-list/tree-search'
import type { DataId } from '../../client/common/bookmark-types'

declare const tab: Extract<SettingsTabProps, { settingTab: 'bookmarks' }>
createElement(TreeList, { ...tab.treeProps, activeItemId: 13 })
createElement(BookmarkSelect, { store: window.store, from: 'sidebar' })
createElement(BookmarkSelect, {
  store: window.store,
  from: 'addTabMenu',
  autoFocus: true,
  panel: { id: 'pane', type: 'terminal' }
})
declare const tree: TreeList
tree.onSelect(7, false)
tree.selectBookmarkById('7', item => { item.id satisfies DataId })
tree.activateRow(tree.getVisibleTreeData().rows[0])
// @ts-expect-error Start a selection using a bookmark ID.
tree.selectBookmarkById({ id: '7' })
// @ts-expect-error The bookmark picker accepts only known caller modes.
createElement(BookmarkSelect, { store: window.store, from: 'settings' })

declare const stored: unknown
const sort = readTreeSort(stored)
createElement(TreeSearch, {
  keyword: '',
  onSearch: tree.handleChange,
  sort,
  onSortChange: next => { next satisfies TreeSort | null }
})
// @ts-expect-error Only host and title are sort keys.
tree.handleSortChange({ field: 'port', dir: 'asc' })
