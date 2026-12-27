import { useEffect, useState } from 'react'
import { auto } from 'manate/react'
import { Button, Input, Space } from 'antd'
import { StopOutlined } from '@ant-design/icons'
import Modal from '../common/modal'
import { terminalRemoteLabel, settingRemoteId, modals } from '../../common/constants'
import { approveViewer, declineViewer, initHost, stopHost } from './host'
import './remote.styl'

const e = window.translate

function Request ({ viewer }) {
  const [code, setCode] = useState('')
  const actions = (
    <Space>
      <Button onClick={declineViewer}>{e('Decline')}</Button>
      <Button
        type='primary' danger disabled={!/^\d{8}$/.test(code)}
        onClick={() => approveViewer(code)}
      >
        {e('Allow control')}
      </Button>
    </Space>
  )
  return (
    <Modal open nativeDialog title={terminalRemoteLabel} width={460} onCancel={declineViewer} maskClosable={false} footer={actions}>
      <div className='remote-host'>
        <p>{e('Request from')} <strong>{viewer}</strong></p>
        <p>{e('Allow this computer to see your primary display and control your mouse and keyboard?')}</p>
        <p>{e('Only allow someone you trust. Enter the 8-digit code shown on the other computer.')}</p>
        <Input
          aria-label='Pairing code' autoComplete='off' inputMode='numeric'
          value={code} onChange={ev => setCode(ev.target.value.replace(/\D/g, '').slice(0, 8))}
        />
      </div>
    </Modal>
  )
}

export default auto(function RemoteHost () {
  const { store } = window
  const { step, viewer } = store.remoteHost
  useEffect(initHost, [])

  if (step === 'request') return <Request viewer={viewer} />
  if (step !== 'connected') return null
  if (store.showModal === modals.setting && store.settingItem.id === settingRemoteId) return null
  return (
    <div className='remote-sharing' role='status'>
      <span>{e('Sharing desktop with')} {viewer}</span>
      <Button danger type='primary' icon={<StopOutlined />} onClick={stopHost}>{e('Stop sharing')}</Button>
    </div>
  )
})
