import { useState } from 'react'
import { CheckOutlined, FolderOutlined, SearchOutlined } from '@ant-design/icons'
import { Tree, Modal, Input } from 'antd'
import { auto } from 'manate/react'
import { defaultBookmarkGroupId } from '../../common/constants'
import ItemIcon from '../common/item-icon'
import { bmLabel as label } from './bookmark-modes'
import { groupOptions } from './group-options'

const rootId = '__root__'

function destinations (groups, item, isGroup, query) {
  const field = isGroup ? 'bookmarkGroupIds' : 'bookmarkIds'
  const parent = groups.find(g => g[field]?.includes(item.id))
  const options = groupOptions(groups, isGroup ? item.id : null, defaultBookmarkGroupId)
  const current = options.find(o => o.value === parent?.id)
  const top = label('顶级分组', 'Top level')
  if (isGroup && parent) options.unshift({ value: rootId, label: top, chain: [] })

  // Keep the ancestors of every match, including same-named groups in different branches.
  const words = query.trim().toLowerCase().split(/\s+/)
  const visible = new Set()
  for (const option of options) {
    if (words.every(word => option.label.toLowerCase().includes(word))) {
      visible.add(option.value)
      for (const g of option.chain) visible.add(g.id)
    }
  }
  const nodes = new Map()
  const tree = []
  for (const option of options) {
    if (!visible.has(option.value)) continue
    const group = option.chain.at(-1)
    const node = {
      key: option.value,
      title: group?.title || top,
      path: option.label,
      group,
      disabled: option.value === parent?.id,
      children: []
    }
    nodes.set(node.key, node)
    const owner = nodes.get(option.chain.at(-2)?.id)
    if (owner) owner.children.push(node)
    else tree.push(node)
  }
  return { tree, nodes, field, parent, path: current?.label || top }
}

export default auto(function MoveItemModal ({ store }) {
  const [groupId, setGroupId] = useState()
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState([])
  const { moveItem: item, moveItemIsGroup: isGroup, bookmarkGroups } = store
  if (!store.openMoveModal || !item) return null
  const { tree, nodes, path } = destinations(bookmarkGroups, item, isGroup, search)
  const selected = nodes.get(groupId)
  const name = item.title || item.host || item.type
  const expanded = [...nodes.keys()].filter(key => !collapsed.includes(key))

  function close () {
    store.storeAssign({ openMoveModal: false, moveItem: null, moveItemIsGroup: false })
  }

  function confirm () {
    const groups = store.bookmarkGroups
    const { nodes, field, parent } = destinations(groups, item, isGroup, search)
    const target = nodes.get(groupId)
    if (!target || target.disabled) return
    const group = target.group
    const source = isGroup ? groups.find(g => g.id === item.id) : item
    if (!source || group?.[field]?.includes(item.id)) return
    if (parent) parent[field] = parent[field].filter(id => id !== item.id)
    if (group) {
      group[field] = [item.id, ...(group[field] || [])]
      if (isGroup) source.level = (group.level || 1) + 1
    } else {
      delete source.level
    }
    close()
  }

  function renderTitle (node) {
    const { group, disabled, key } = node
    return (
      <span className='move-row' title={node.path}>
        <ItemIcon icon={group?.icon} color={group?.color} size={16} fallback={<FolderOutlined style={{ color: group?.color }} />} />
        <span className='move-name'>{node.title}</span>
        {disabled && <small>{label('当前位置', 'Current')}</small>}
        {key === groupId && !disabled && <CheckOutlined />}
      </span>
    )
  }

  return (
    <Modal
      open centered width={480} className='bm-dialog bm-move'
      title={isGroup ? label('移动分组', 'Move group') : label('移动书签', 'Move bookmark')}
      onCancel={close} onOk={confirm} okText={label('移动到此处', 'Move here')}
      okButtonProps={{ disabled: !selected || selected.disabled }}
    >
      <div className='bm-preview' style={{ '--group-color': item.color || 'var(--primary)' }}>
        <span className='bm-emblem'>
          <ItemIcon icon={item.icon} color={item.color} size={23} fallback={isGroup ? <FolderOutlined /> : undefined} />
        </span>
        <div>
          <strong title={name}>{name}</strong>
          <div title={path}>{label('当前位置', 'Current')} · {path}</div>
        </div>
      </div>
      <Input
        autoFocus allowClear prefix={<SearchOutlined />} value={search}
        placeholder={label('搜索分组名称或路径', 'Search groups or paths')}
        onChange={e => { setSearch(e.target.value); setGroupId(undefined); setCollapsed([]) }}
      />
      <div className='move-item-tree-wrap'>
        {tree.length
          ? (
            <Tree
              blockNode className='move-item-tree' treeData={tree} titleRender={renderTitle}
              selectedKeys={selected ? [groupId] : []} onSelect={keys => setGroupId(keys[0])}
              expandedKeys={expanded} autoExpandParent={false}
              onExpand={keys => setCollapsed([...nodes.keys()].filter(key => !keys.includes(key)))}
            />
            )
          : <div className='move-empty'>{label('没有找到匹配的分组', 'No matching groups')}</div>}
      </div>
      <div className='move-target' aria-live='polite'>
        {label('移动到', 'Move to')}
        <strong title={selected?.path}>{selected?.path || label('请选择目标分组', 'Select a destination')}</strong>
      </div>
    </Modal>
  )
})
