import type { SettingsTabProps } from './setting-modal'
import { normalizeIcon } from '../../common/icon-value.ts'
import SettingCol from './col'
import BookmarkForm from '../bookmark-form'
import TreeList from './bookmark-tree-list'
import { getRowKey } from '../tree-list/tree-list-rows.ts'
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
          type={settingTab}
          formData={'bookmarkIds' in settingItem
            ? { ...settingItem, icon: normalizeIcon(settingItem.icon) }
            : settingItem}
        />
      </SettingCol>
    </div>
  )
}
