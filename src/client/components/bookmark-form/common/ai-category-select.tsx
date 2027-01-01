import { TreeSelect } from 'antd'
import formatBookmarkGroups, { type GroupNode } from './bookmark-group-tree-format.ts'
import type { BookmarkGroup, DataId } from '../../../common/bookmark-types'

const e = window.translate

interface Props {
  bookmarkGroups?: readonly (BookmarkGroup | string)[]
  value?: DataId
  onChange?: (categoryId: DataId) => void
  disabled?: boolean
}

export default function AICategorySelect ({
  bookmarkGroups = [],
  value,
  onChange,
  disabled = false
}: Props) {
  const tree = formatBookmarkGroups(bookmarkGroups)

  const handleChange = (categoryId: DataId) => {
    if (onChange) {
      onChange(categoryId)
    }
  }

  return (
    <div className='pd1b'>
      <label className='iblock mg1r'>{e('bookmarkCategory')}</label>
      <TreeSelect<DataId, GroupNode>
        value={value}
        treeData={tree}
        getPopupContainer={trigger => trigger.closest('dialog') || document.body}
        treeDefaultExpandAll
        showSearch
        disabled={disabled}
        onChange={handleChange}
        style={{ minWidth: 200 }}
      />
    </div>
  )
}
