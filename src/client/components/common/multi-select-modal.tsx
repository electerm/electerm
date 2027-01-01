import { useState } from 'react'
import Modal from './modal'
import BookmarkTreeSelect from '../bookmark-form/tree-select'
import type { DataId } from '../../common/bookmark-types'

const e = window.translate

interface MultiSelectModalProps {
  open: boolean
  onClose: () => void
}

const MultiSelectModal = ({ onClose, open }: MultiSelectModalProps) => {
  const [checkedKeys, setCheckedKeys] = useState<DataId[]>([])
  const [expandedKeys, setExpandedKeys] = useState<DataId[]>([])
  if (!open) {
    return null
  }
  const { store } = window
  return (
    <Modal
      title={e('open') + ' ' + e('bookmarks')}
      open={open}
      onCancel={onClose}
      footer={null}
    >
      <BookmarkTreeSelect
        type='open'
        onClose={onClose}
        bookmarks={store.bookmarks}
        bookmarkGroups={store.bookmarkGroups}
        expandedKeys={expandedKeys}
        checkedKeys={checkedKeys}
        onExpand={setExpandedKeys}
        onCheck={setCheckedKeys}
      />
    </Modal>
  )
}

export default MultiSelectModal
