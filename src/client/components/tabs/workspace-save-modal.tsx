/**
 * Workspace save modal component - standalone modal
 */

import { useLayoutEffect, useState } from 'react'
import { auto } from '@electerm/manate/react'
import type { ClientStore } from '../../types/platform'
import Modal from '../common/modal'
import { Input, Select, Button, Space, Radio } from 'antd'
import message from '../common/message'
import { SaveOutlined, EditOutlined } from '@ant-design/icons'

const e = window.translate

interface Props {
  store: Pick<ClientStore, 'workspaceSaveModalVisible' | 'workspaces'>
}

export default auto(function WorkspaceSaveModal ({ store }: Props) {
  useLayoutEffect(() => window.et.deferProfileRefresh?.('workspaces'), [])
  const { workspaceSaveModalVisible, workspaces } = store
  const [name, setName] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [saveMode, setSaveMode] = useState<'new' | 'overwrite'>('new')

  if (!workspaceSaveModalVisible) {
    return null
  }

  function handleClose () {
    window.store.workspaceSaveModalVisible = false
  }

  function handleSave () {
    if (saveMode === 'new') {
      if (!name.trim()) {
        message.error(e('name needed'))
        return
      }
      window.store.saveWorkspace(name.trim())
      message.success(e('saved'))
    } else {
      if (!selectedId) {
        message.error('please Select Workspace')
        return
      }
      const ws = workspaces.find(w => w.id === selectedId)
      window.store.saveWorkspace(ws?.name || name, selectedId)
      message.success(e('saved'))
    }
    setName('')
    setSelectedId(null)
    setSaveMode('new')
    handleClose()
  }

  function handleCancel () {
    setName('')
    setSelectedId(null)
    setSaveMode('new')
    handleClose()
  }

  const options = workspaces.map(w => ({
    label: w.name,
    value: w.id
  }))

  return (
    <Modal
      title={e('save')}
      open={workspaceSaveModalVisible}
      onCancel={handleCancel}
      footer={null}
      width={400}
    >
      <div className='pd1y'>
        <Space orientation='vertical' className='width-100'>
          <Radio.Group
            value={saveMode}
            onChange={ev => setSaveMode(ev.target.value)}
          >
            <Radio value='new'>
              <SaveOutlined className='mg1r' />
              {e('saveAsNew')}
            </Radio>
            <Radio value='overwrite' disabled={!workspaces.length}>
              <EditOutlined className='mg1r' />
              {e('overwrite')}
            </Radio>
          </Radio.Group>

          {saveMode === 'new'
            ? (
              <Input
                placeholder={e('name')}
                value={name}
                onChange={e => setName(e.target.value)}
                onPressEnter={handleSave}
              />
              )
            : (
              <Select<string | null>
                placeholder={e('workspaces')}
                value={selectedId}
                onChange={setSelectedId}
                options={options}
                style={{ width: '100%' }}
              />
              )}

          <div className='pd1t'>
            <Button type='primary' onClick={handleSave}>
              {e('save')}
            </Button>
            <Button className='mg1l' onClick={handleCancel}>
              {e('cancel')}
            </Button>
          </div>
        </Space>
      </div>
    </Modal>
  )
})
