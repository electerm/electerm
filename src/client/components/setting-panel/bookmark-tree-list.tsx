import type { SettingsTabProps } from './setting-modal'
import TreeList from '../tree-list/tree-list'
import BookmarkTreeSelect from '../bookmark-form/tree-select'

export default function BookmarkTreeList (props: Extract<SettingsTabProps, { settingTab: 'bookmarks' }>['treeProps']) {
  return props.bookmarkSelectMode
    ? (
      <BookmarkTreeSelect
        {...props}
        type='delete'
      />
      )
    : (
      <TreeList {...props} />
      )
}
