/**
 * data import/export
 */

import { syncIntervalOptions, syncDirectionOptions } from '../../common/setting-options'
import type { ClientStore, SyncSettings } from '../../types/platform'
import {
  Button,
  Select,
  Space
} from 'antd'
import {
  ImportOutlined,
  ExportOutlined
} from '@ant-design/icons'
import Upload from '../common/upload'
import SwitchLabel from '../common/switch'
import HelpIcon from '../common/help-icon'

const e = window.translate

const intervalOptions = syncIntervalOptions(e)
const directionOptions = syncDirectionOptions(e)

export default function DataTransport (props: Pick<ClientStore, 'config'>) {
  const txt = e('autoSync')
  const {
    store
  } = window

  const syncSetting = props.config.syncSetting || {}
  const autoSyncEnabled = syncSetting.autoSync || false
  const autoSyncInterval = syncSetting.autoSyncInterval || 0
  const autoSyncDirection = syncSetting.autoSyncDirection || 'upload'

  function handleAutoSync (checked: boolean) {
    store.updateSyncSetting({
      autoSync: checked
    })
  }

  function handleIntervalChange (value: number) {
    store.updateSyncSetting({
      autoSyncInterval: value
    })
  }

  function handleDirectionChange (value: NonNullable<SyncSettings['autoSyncDirection']>) {
    store.updateSyncSetting({
      autoSyncDirection: value
    })
  }

  return (
    <div className='pd2 fix sync-data-transport'>
      <div className='fleft'>
        <Button
          icon={<ExportOutlined />}
          className='mg1r'
          onClick={store.handleExportAllData}
        >
          {e('export')}
        </Button>
        <Upload
          beforeUpload={store.importAll}
          fileList={[]}
          className='inline'
        >
          <Button
            icon={<ImportOutlined />}
          >
            {e('importFromFile')}
          </Button>
        </Upload>
      </div>
      <div className='fright'>
        <SwitchLabel
          checked={autoSyncEnabled}
          label={txt}
          onChange={handleAutoSync}
          className='mg3l mg1r'
        />
        {autoSyncEnabled && (
          <Space className='mg1l' size='small'>
            <Select
              value={autoSyncInterval}
              onChange={handleIntervalChange}
              options={intervalOptions}
              style={{ width: 120 }}
              popupMatchSelectWidth={false}
            />
            <Select
              value={autoSyncDirection}
              onChange={handleDirectionChange}
              options={directionOptions}
              style={{ width: 100 }}
              popupMatchSelectWidth={false}
            />
          </Space>
        )}
        <HelpIcon
          link='https://github.com/electerm/electerm/wiki/Auto-data-Sync'
        />
      </div>
    </div>
  )
}
