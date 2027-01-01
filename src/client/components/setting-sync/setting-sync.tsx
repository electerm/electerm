/**
 * sync setting module entry
 */

import { webdavOrigin } from '../../common/webdav-origin'
import { Tabs, Spin } from 'antd'
import { useEffect } from 'react'
import SyncForm from './setting-sync-form'
import { allowedSyncTypes, type SyncType } from '../../common/constants'
import type { ClientStore } from '../../types/platform'
import DataTransport from './data-import'
import DataSelect from './data-select'
import { auto } from '@electerm/manate/react'

type Props = Pick<ClientStore, 'config' | 'syncType'>

// Only pass the displayed fields from the server's status record to React.
function readServerStatus (status: ClientStore['syncServerStatus'][SyncType]) {
  if (!status) return
  const { lastSyncTime, electermVersion, deviceName } = status
  return {
    lastSyncTime: typeof lastSyncTime === 'number' || typeof lastSyncTime === 'string' ? lastSyncTime : undefined,
    electermVersion: typeof electermVersion === 'string' ? electermVersion : undefined,
    deviceName: typeof deviceName === 'string' ? deviceName : undefined
  }
}

export default auto(function SyncSettingEntry (props: Props) {
  const { config } = props
  const { syncSetting = {} } = config
  const { store } = window
  const types = allowedSyncTypes()
  const handleChange = (key: string) => {
    const next = types.find(type => type === key)
    if (next) store.syncType = next
  }
  const type = types.includes(props.syncType)
    ? props.syncType
    : types[0]
  useEffect(() => {
    if (store.syncType !== type) {
      store.syncType = type
    }
  }, [type])
  function renderForm () {
    const webdav = type === 'webdav'
    const formData = {
      gistId: syncSetting[`${type}GistId`],
      token: syncSetting[`${type}AccessToken`],
      url: syncSetting[`${type}Url`],
      apiUrl: syncSetting[`${type}ApiUrl`],
      lastSyncTime: syncSetting[`${type}LastSyncTime`],
      syncPassword: syncSetting[`${type}SyncPassword`],
      proxy: syncSetting[`${type}Proxy`],
      serverUrl: webdav ? syncSetting.webdavServerUrl : undefined,
      username: webdav ? syncSetting.webdavUsername : undefined,
      password: webdav ? syncSetting.webdavPassword : undefined,
      skipVerify: webdav && !!syncSetting.webdavSkipVerify
    }
    if (webdav && syncSetting.webdavAuthOrigin &&
        syncSetting.webdavAuthOrigin !== webdavOrigin(formData.serverUrl)) {
      formData.username = ''
      formData.password = ''
      formData.skipVerify = false
    }
    return (
      <SyncForm
        syncType={type}
        serverStatus={readServerStatus(store.syncServerStatus[type])}
        formData={formData}
      />
    )
  }
  const syncItems = types.map(type => {
    return {
      key: type,
      label: type,
      children: null
    }
  })
  const dataSelectProps = {
    dataSyncSelected: store.getSyncGroups()
  }
  const dataImportProps = {
    config
  }
  return (
    <div className='pd2l'>
      <DataTransport {...dataImportProps} />
      <Spin spinning={store.isSyncingSetting}>
        <Tabs
          activeKey={type}
          onChange={handleChange}
          items={syncItems}
        />
        {
          renderForm()
        }
        <DataSelect {...dataSelectProps} />
      </Spin>
    </div>
  )
})
