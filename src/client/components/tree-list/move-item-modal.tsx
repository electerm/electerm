// render bookmark select, use antd tree
import { useState, useEffect } from 'react'
import {
  MergeOutlined,
  SearchOutlined
} from '@ant-design/icons'
import buildGroupData, { type GroupNode } from '../bookmark-form/common/bookmark-group-tree-format'
import type { BookmarkId, StoredBookmarkGroup, StoreState } from '../../store/init-state'
import { Tree, Button, Input, type TreeProps } from 'antd'
import Modal from '../common/modal'
import { action as manateAction, type writeEmitter } from '@electerm/manate'
import { auto } from '@electerm/manate/react'
const action: typeof writeEmitter.action = manateAction
const e = window.translate

// Normalization gives empty IDs a new ID. Any nonempty string, including
// "__root__", can name a real imported destination.
const rootId = ''

interface Props {
  store: Pick<StoreState, 'openMoveModal' | 'moveItem' | 'moveItemIsGroup' | 'bookmarkGroups'>
}

// Helper function to filter tree data based on search text
function filterTreeData (data: GroupNode[], searchText: string) {
  if (!searchText) {
    return data
  }
  const lowerSearch = searchText.toLowerCase()

  function filterNodes (nodes: GroupNode[]): GroupNode[] {
    return nodes.reduce<GroupNode[]>((acc, node) => {
      const title = typeof node.title === 'string'
        ? node.title
        : node.key === rootId ? e('ROOT') : ''
      const children = node.children ? filterNodes(node.children) : []

      if (title.toLowerCase().includes(lowerSearch) || children.length > 0) {
        acc.push({
          ...node,
          children: children.length > 0 ? children : node.children
        })
      }
      return acc
    }, [])
  }

  return filterNodes(data)
}

// Helper function to get all keys from tree data
function getAllKeys (data: GroupNode[]) {
  const keys: BookmarkId[] = []
  function traverse (nodes: GroupNode[]) {
    for (const node of nodes) {
      keys.push(node.key)
      if (node.children) {
        traverse(node.children)
      }
    }
  }
  traverse(data)
  return keys
}

export default auto(function MoveItemModal (props: Props) {
  const [groupId, setGroupId] = useState<BookmarkId>()
  const [searchText, setSearchText] = useState('')
  const {
    openMoveModal,
    moveItem,
    moveItemIsGroup,
    bookmarkGroups
  } = props.store

  function onCancelMoveItem () {
    window.store.storeAssign({
      openMoveModal: false,
      moveItem: null,
      moveItemIsGroup: false
    })
  }

  // Reset groupId and search when modal opens
  useEffect(() => {
    if (openMoveModal) {
      setGroupId(undefined)
      setSearchText('')
    }
  }, [openMoveModal])

  if (!openMoveModal || !moveItem) {
    return null
  }

  // Find current parent folder
  const membership = moveItemIsGroup ? 'bookmarkGroupIds' : 'bookmarkIds'
  const isParent = (group: StoredBookmarkGroup | string): group is StoredBookmarkGroup =>
    typeof group !== 'string' && !!group[membership]?.includes(moveItem.id)
  const currentParentId = bookmarkGroups.find(isParent)?.id

  // Build tree data with disabled folder for self and current parent
  const data = buildGroupData(bookmarkGroups, moveItemIsGroup ? moveItem.id : null, false, currentParentId)

  // if it is a group and can move to root, add root option
  if (moveItemIsGroup && currentParentId !== undefined) {
    const title = <span><MergeOutlined /> {e('ROOT')}</span>
    data.unshift({
      title,
      value: rootId,
      key: rootId,
      disabled: false
    })
  }

  // Filter tree data based on search
  const filteredData = filterTreeData(data, searchText)
  const expandedKeys = getAllKeys(filteredData)

  const onTreeSelect: TreeProps<GroupNode>['onSelect'] = (keys, { node }) => {
    if (keys.length && !node.disabled) setGroupId(node.value)
  }

  // Persist both ends together so a deleted destination cannot orphan the item.
  const onSelect = action(() => {
    const {
      bookmarkGroups
    } = window.store

    const group = bookmarkGroups.find((item): item is StoredBookmarkGroup =>
      typeof item !== 'string' && item.id === groupId)
    if (!group && (!moveItemIsGroup || groupId !== rootId)) {
      return
    }
    // Find and update the original parent group
    const currentParentGroup = bookmarkGroups.find(isParent)
    if (currentParentGroup) {
      currentParentGroup[membership] = (currentParentGroup[membership] || []).filter(id => id !== moveItem.id)
    }
    if (!group) {
      delete moveItem.level
      return onCancelMoveItem()
    }

    if (moveItemIsGroup) moveItem.level = (group.level || 1) + 1
    group[membership] = [moveItem.id, ...(group[membership] || [])]
    onCancelMoveItem()
  })

  const footer = (
    <>
      <Button
        type='primary'
        onClick={onSelect}
        disabled={groupId === undefined}
      >
        {e('ok')}
      </Button>
      <Button
        onClick={onCancelMoveItem}
        className='mg1l'
      >
        {e('cancel')}
      </Button>
    </>
  )

  const modalProps = {
    open: openMoveModal,
    title: e('moveTo'),
    footer,
    onCancel: onCancelMoveItem
  }

  const treeProps = {
    treeData: filteredData,
    onSelect: onTreeSelect,
    selectedKeys: groupId === undefined ? [] : [groupId],
    expandedKeys,
    autoExpandParent: true,
    className: 'width-100 move-item-tree'
  }

  return (
    <Modal {...modalProps}>
      <div className='pd1b'>
        <Input
          placeholder={e('search')}
          prefix={<SearchOutlined />}
          value={searchText}
          onChange={e => setSearchText(e.target.value)}
          allowClear
        />
      </div>
      <div className='move-item-tree-wrap'>
        <Tree
          {...treeProps}
        />
      </div>
    </Modal>
  )
})
