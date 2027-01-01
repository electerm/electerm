import type { SettingsTabProps } from './setting-modal'
import SettingCol from './col'
import BookmarkForm from '../bookmark-form'
import TreeList from './bookmark-tree-list'
import { getRowKey } from '../tree-list/tree-list-rows.js'
import {
  settingMap
} from '../../common/constants'

export default function TabBookmarks (props: SettingsTabProps) {
  const {
    settingTab
  } = props
  if (settingTab !== settingMap.bookmarks) {
    return null
  }
  const {
    settingItem,
    treeProps,
    formProps
  } = props
  return (
    <div
      className='setting-tabs-bookmarks'
    >
      <SettingCol>
        <div className='model-bookmark-tree-wrap'>
          <TreeList
            {...treeProps}
          />
        </div>
        <BookmarkForm
          key={getRowKey(settingItem.id, false)}
          {...formProps}
        />
      </SettingCol>
    </div>
  )
}
