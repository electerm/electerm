import { useState } from 'react'
import { Input, Modal, Select } from 'antd'
import { FolderOutlined } from '@ant-design/icons'
import { action } from 'manate'
import { defaultBookmarkGroupId, maxBookmarkGroupTitleLength } from '../../common/constants'
import { findBookmarkGroupParent } from '../../common/bookmark-group-tree'
import uid from '../../common/uid'
import ItemIcon from '../common/item-icon'
import { AppearancePanel } from '../common/appearance-picker'
import { groupOptions, saveGroup } from './group-options'

const label = (cn, en) => /^zh/i.test(window.store.config.language || window.initLanguage) ? cn : en

export default function GroupDialog ({ request, onClose }) {
  const store = window.store
  const groups = store.bookmarkGroups
  const item = request.item
  const [title, setTitle] = useState(item?.title || '')
  const [color, setColor] = useState(item ? item.color : request.parent?.color || '#54aeff')
  const [icon, setIcon] = useState(item?.icon || '')
  const [parentId, setParent] = useState(request.parent?.id ?? findBookmarkGroupParent(groups, item?.id)?.id ?? null)
  const [error, setError] = useState('')
  const options = groupOptions(groups, item?.id, defaultBookmarkGroupId)
  const selected = options.find(o => o.value === parentId)
  const root = label('顶级分组', 'Top level')
  const name = item ? label('编辑分组', 'Edit group') : request.parent ? label('新建子分组', 'New subgroup') : label('新建分组', 'New group')
  const handleSave = action(() => {
    const id = item?.id ?? uid()
    const result = saveGroup(store.bookmarkGroups, { id, creating: !item, parentId, title, color, icon }, defaultBookmarkGroupId)
    if (result) {
      return setError(result === 'duplicate' ? label('同级已有同名分组', 'Name already used at this level') : label('分组已变化，请重新选择上级分组', 'Choose an available parent group'))
    }
    const chain = selected?.chain.map(g => g.id) || []
    store.expandedKeys = [...new Set([...store.expandedKeys, ...chain, id])]
    store.currentBookmarkGroupId = id
    onClose(id)
  })
  const path = selected?.label || root
  const submit = item ? label('保存修改', 'Save changes') : label('创建分组', 'Create group')
  return (
    <Modal
      open centered className='bm-dialog' title={name} width={480}
      onCancel={() => onClose()} onOk={handleSave} okText={submit}
      okButtonProps={{ disabled: !title.trim() }}
    >
      <div className='bm-preview' style={{ '--group-color': color || 'var(--primary)' }}>
        <span className='bm-emblem'>
          <ItemIcon icon={icon} color={color} size={26} fallback={<FolderOutlined />} />
        </span>
        <div>
          <strong title={title.trim()}>{title.trim() || label('未命名分组', 'Untitled group')}</strong>
          <div title={path}>{path}</div>
        </div>
      </div>
      <div className='bm-details'>
        <label htmlFor='bm-name'>{label('分组名称', 'Group name')}</label>
        <Input
          id='bm-name' autoFocus value={title} maxLength={maxBookmarkGroupTitleLength}
          placeholder={label('输入分组名称', 'Enter a group name')}
          onChange={e => { setTitle(e.target.value); setError('') }}
          onPressEnter={e => { if (title.trim() && !e.nativeEvent.isComposing) handleSave() }}
        />
        <label htmlFor='bm-parent'>{label('上级分组', 'Parent group')}</label>
        <Select
          id='bm-parent' className='bm-parent' value={parentId ?? ''} disabled={item?.id === defaultBookmarkGroupId}
          showSearch optionFilterProp='label' onChange={v => { setParent(v === '' ? null : v); setError('') }}
          options={[{ value: '', label: root }, ...options]}
        />
      </div>
      {error && <div role='alert'>{error}</div>}
      <AppearancePanel folder color={color} icon={icon} onColorChange={setColor} onIconChange={setIcon} />
    </Modal>
  )
}
