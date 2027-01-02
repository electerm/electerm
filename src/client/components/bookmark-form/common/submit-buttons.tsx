/**
 * Common submit buttons component for bookmark forms
 * Put the primary action first on mobile so it is visible before scrolling.
 */
import { auto } from '@electerm/manate/react'
import { Button } from 'antd'
import {
  ExperimentOutlined,
  LinkOutlined,
  PlusOutlined,
  SaveOutlined,
  ThunderboltOutlined
} from '@ant-design/icons'

const e = window.translate

interface Props {
  onSave: () => void
  onSaveAndCreateNew: () => void
  onConnect: () => void
  onTestConnection?: () => void
  testing?: boolean
}

export default auto(function SubmitButtons ({
  onSave,
  onSaveAndCreateNew,
  onConnect,
  onTestConnection,
  testing
}: Props) {
  const mobile = window.store.isMobile
  const saveAndConnect = (
    <Button type='primary' htmlType='submit' icon={<ThunderboltOutlined />}>
      {e('saveAndConnect')}
    </Button>
  )
  return (
    <div className='bf-actions'>
      {mobile && saveAndConnect}
      {onTestConnection && (
        <Button
          className='bf-action-test'
          icon={<ExperimentOutlined />}
          loading={testing}
          onClick={onTestConnection}
        >
          {e('testConnection')}
        </Button>
      )}
      <Button icon={<LinkOutlined />} onClick={onConnect}>
        {e('connect')}
      </Button>
      <Button icon={<PlusOutlined />} onClick={onSaveAndCreateNew}>
        {e('saveAndCreateNew')}
      </Button>
      <Button icon={<SaveOutlined />} onClick={onSave}>
        {e('save')}
      </Button>
      {!mobile && saveAndConnect}
    </div>
  )
})
