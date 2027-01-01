/**
 * Workspace select content component
 */

import type { MouseEvent } from 'react'
import { Button, Empty, Popconfirm } from 'antd'
import {
  SaveOutlined,
  DeleteOutlined
} from '@ant-design/icons'
import { auto } from '@electerm/manate/react'
import type { ClientStore } from '../../types/platform'

const e = window.translate

interface Props {
  store: Pick<ClientStore, 'workspaces'>
}

export default auto(function WorkspaceSelect (props: Props) {
  const { store } = props
  const { workspaces } = store

  function handleLoadWorkspace (id: string) {
    window.store.switchWorkspace(id)
  }

  function handleDeleteWorkspace (id: string, ev?: MouseEvent) {
    ev?.stopPropagation()
    window.store.deleteWorkspace(id)
  }

  function handleSaveClick () {
    window.store.workspaceSaveModalVisible = true
  }

  return (
    <div className='workspace-menu-content'>
      <div className='workspace-save-btn pd1b'>
        <Button
          type='primary'
          icon={<SaveOutlined />}
          size='small'
          onClick={handleSaveClick}
          block
        >
          {e('save')}
        </Button>
      </div>
      {workspaces.length === 0
        ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description='No items'
          />
          )
        : (
          <div className='workspace-list'>
            {workspaces.map(ws => (
              <div
                key={ws.id}
                className='workspace-item'
                onClick={() => handleLoadWorkspace(ws.id)}
              >
                <span className='workspace-name'>{ws.name}</span>
                <Popconfirm
                  title={e('del') + '?'}
                  onConfirm={(ev) => handleDeleteWorkspace(ws.id, ev)}
                  onCancel={(ev) => ev?.stopPropagation()}
                  okText={e('ok')}
                  cancelText={e('cancel')}
                >
                  <DeleteOutlined
                    className='workspace-delete-icon'
                    onClick={(ev) => ev.stopPropagation()}
                  />
                </Popconfirm>
              </div>
            ))}
          </div>
          )}
    </div>
  )
})
