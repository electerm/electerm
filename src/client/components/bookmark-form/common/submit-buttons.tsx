/**
 * Common submit buttons component for bookmark forms
 * A sticky action bar: test on the left, save/connect actions on the right,
 * with "save and connect" as the single primary action.
 */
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

export default function SubmitButtons ({
  onSave,
  onSaveAndCreateNew,
  onConnect,
  onTestConnection,
  testing
}: Props) {
  return (
    <div className='bf-actions'>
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
      <Button type='primary' htmlType='submit' icon={<ThunderboltOutlined />}>
        {e('saveAndConnect')}
      </Button>
    </div>
  )
}
