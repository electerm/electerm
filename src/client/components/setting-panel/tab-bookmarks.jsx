import { useRef } from 'react'
import Modal from '../common/modal'
import SettingCol from './col'
import BookmarkForm from '../bookmark-form'
import TreeList from './bookmark-tree-list'
import {
  settingMap
} from '../../common/constants'

export default function TabBookmarks (props) {
  const dirty = useRef(false)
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
  function beforeLeave (proceed) {
    if (!dirty.current) return proceed()
    const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
    Modal.confirm({
      title: zh ? '放弃未保存的书签修改？' : 'Discard unsaved bookmark changes?',
      okText: zh ? '放弃修改' : 'Discard',
      cancelText: window.translate('cancel'),
      onOk: () => {
        dirty.current = false
        proceed()
      }
    })
  }
  return (
    <div
      className='setting-tabs-bookmarks'
    >
      <SettingCol>
        <div className='model-bookmark-tree-wrap'>
          <TreeList
            {...treeProps}
            beforeLeave={beforeLeave}
          />
        </div>
        <BookmarkForm
          key={settingItem.id}
          {...formProps}
          dirtyRef={dirty}
        />
      </SettingCol>
    </div>
  )
}
