import { useEffect } from 'react'
import { auto } from 'manate/react'
import { Button } from 'antd'
import { StopOutlined } from '@ant-design/icons'
import { settingRemoteId, modals } from '../../common/constants'
import { initHost, stopHost } from './host'
import { hostActionLabel, hostStatusLabel } from './labels'
import './remote.styl'

export default auto(function RemoteHost () {
  const { store } = window
  const { step, viewer } = store.remoteHost
  useEffect(initHost, [])

  if (step !== 'connected') return null
  if (store.showModal === modals.setting && store.settingItem.id === settingRemoteId) return null
  return (
    <div className='remote-sharing' role='status'>
      <span>{hostStatusLabel(step)} · {viewer}</span>
      <Button danger type='primary' icon={<StopOutlined />} onClick={stopHost}>{hostActionLabel('stop', 'sharing')}</Button>
    </div>
  )
})
