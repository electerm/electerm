import {
  CloseOutlined,
  CopyOutlined,
  EditOutlined,
  EllipsisOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  RightSquareOutlined
} from '@ant-design/icons'
import {
  Button,
  Dropdown,
  Popconfirm
} from 'antd'
import { useState } from 'react'
import { bmLabel } from './bookmark-modes'
import CopyBookmark from '../bookmark-form/copy-bookmark'
import {
  defaultBookmarkGroupId
} from '../../common/constants'

const e = window.translate

export default function TreeItemOp (props) {
  const [pendingDeleteItem, setPendingDeleteItem] = useState(null)
  const {
    item,
    isGroup,
    staticList,
    del,
    openAll,
    openMoveModal,
    editItem,
    addSubCat,
    duplicateItem
  } = props

  if (!item) {
    return null
  }

  const isDefaultGroup = item.id === defaultBookmarkGroupId
  const canShowSharedOps = !staticList && !isDefaultGroup

  const handleDel = (event) => {
    del(pendingDeleteItem || item, event)
    setPendingDeleteItem(null)
  }

  const handleDeleteOpenChange = (open) => {
    setPendingDeleteItem(open ? item : null)
  }

  const handleOpenMoveModal = (event) => {
    openMoveModal(event, item, isGroup)
  }

  const handleEditItem = (event) => {
    editItem(event, item, isGroup)
  }

  const handleAddSubCat = (event) => {
    addSubCat(event, item)
  }

  const handleDuplicateItem = (event) => {
    duplicateItem(event, item)
  }

  const handleOpenAll = () => {
    openAll(item)
  }

  const buttons = []

  if (!isGroup && item.id) {
    buttons.push(
      <CopyBookmark key='share-bookmark' getValues={() => item} />
    )
  }

  if (isGroup && !staticList) {
    buttons.push(
      <FolderAddOutlined
        key='new-tree'
        title={bmLabel('添加子分组', 'Add subgroup')}
        onClick={handleAddSubCat}
      />
    )
  }

  if (isGroup && staticList) {
    buttons.push(
      <Dropdown
        key='group-menu'
        trigger={['click']}
        placement='bottomRight'
        menu={{
          items: [{
            key: 'open-all-tree',
            icon: <FolderOpenOutlined />,
            label: e('openAll'),
            onClick: handleOpenAll
          }]
        }}
      >
        <Button
          type='text'
          icon={<EllipsisOutlined />}
          aria-label={e('menu')}
          aria-haspopup='menu'
        />
      </Dropdown>
    )
  }

  if (!isGroup && !staticList && item.id) {
    buttons.push(
      <CopyOutlined
        key='duplicate-tree'
        title={e('duplicate')}
        onClick={handleDuplicateItem}
      />
    )
  }

  if (canShowSharedOps && !isGroup) {
    buttons.push(
      <RightSquareOutlined
        key='move-tree' title={e('move')}
        onClick={handleOpenMoveModal}
      />
    )
  }

  if (!isDefaultGroup && !staticList) {
    buttons.push(
      <Popconfirm
        key='delete-tree'
        title={e('del') + '?'}
        onConfirm={handleDel}
        onCancel={() => setPendingDeleteItem(null)}
        onOpenChange={handleDeleteOpenChange}
        okText={e('del')}
        cancelText={e('cancel')}
        placement='top'
      >
        <CloseOutlined title={e('del')} />
      </Popconfirm>
    )
  }

  const shouldShowEdit = !((staticList && isGroup) || (!staticList && !isGroup))
  if (shouldShowEdit) {
    buttons.push(
      <EditOutlined
        title={isGroup ? bmLabel('编辑分组、上级目录和外观', 'Edit group, parent and appearance') : e('edit')}
        key='edit-tree'
        onClick={handleEditItem}
        className='edit-icon'
      />
    )
  }

  if (!buttons.length) {
    return null
  }

  return (
    <div
      className={`tree-item-op-wrap${pendingDeleteItem ? ' is-active' : ''}`}
    >
      {buttons}
    </div>
  )
}
