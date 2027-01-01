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
import { useState, type MouseEvent } from 'react'
import type { Bookmark, StoredBookmarkGroup } from '../../store/init-state'
import type { TreeRowItem } from './tree-list-rows'
import CopyBookmark from '../bookmark-form/copy-bookmark'
import {
  defaultBookmarkGroupId
} from '../../common/constants'

const e = window.translate

type ItemClick = MouseEvent<globalThis.HTMLElement>
type Item = Bookmark | StoredBookmarkGroup

export interface TreeItemActions {
  del: (item: Item, event?: ItemClick) => void
  openAll: (item: StoredBookmarkGroup) => void
  openMoveModal: (event: ItemClick, item: Item, isGroup: boolean) => void
  editItem: (event: ItemClick, ...args: [item: StoredBookmarkGroup, isGroup: true] | [item: Bookmark, isGroup: false]) => void
  addSubCat: (event: ItemClick, item: StoredBookmarkGroup) => void
  duplicateItem: (event: ItemClick, item: Bookmark) => void
}

type Props = TreeItemActions & TreeRowItem & { staticList?: boolean }

export default function TreeItemOp (props: Props) {
  const [pendingDeleteItem, setPendingDeleteItem] = useState<Item | null>(null)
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

  const handleDel = (event?: ItemClick) => {
    del(pendingDeleteItem || item, event)
    setPendingDeleteItem(null)
  }

  const handleDeleteOpenChange = (open: boolean) => {
    setPendingDeleteItem(open ? item : null)
  }

  const handleOpenMoveModal = (event: ItemClick) => {
    openMoveModal(event, item, isGroup)
  }

  const handleEditItem = (event: ItemClick) => {
    if (isGroup) editItem(event, item, true)
    else editItem(event, item, false)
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
        title={`${e('new')} ${e('bookmarkCategory')}`}
        onClick={event => addSubCat(event, item)}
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
            onClick: () => openAll(item)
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
        onClick={event => duplicateItem(event, item)}
      />
    )
  }

  if (canShowSharedOps) {
    buttons.push(
      <RightSquareOutlined
        key='move-tree'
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
        title={e('edit')}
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
