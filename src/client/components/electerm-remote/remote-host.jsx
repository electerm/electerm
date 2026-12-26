import { useEffect, useRef, useState } from 'react'
import { Button, Input, InputNumber, Select, Space } from 'antd'
import { StopOutlined } from '@ant-design/icons'
import Modal from '../common/modal'
import { terminalRemoteLabel } from '../../common/constants'
import { remotePort } from './lan'
import { remotePeer } from './peer'
import './remote.styl'

const e = window.translate

export default function RemoteHost () {
  const [addresses, setAddresses] = useState([])
  const [host, setHost] = useState('')
  const [port, setPort] = useState(remotePort)
  const [step, setStep] = useState('idle')
  const [error, setError] = useState('')
  const [viewer, setViewer] = useState('')
  const [code, setCode] = useState('')
  const peer = useRef()
  const idle = step === 'idle'
  const pending = step === 'request'

  useEffect(() => {
    window.pre.runGlobalAsync('remoteDesktop', 'addresses').then(list => {
      setAddresses(list)
      setHost(list[0])
      if (!list.length) setError(e('Connect this computer to a LAN with a private IPv4 address.'))
    }).catch(err => setError(err.message))
    return () => peer.current?.close()
  }, [])

  function stop () {
    peer.current?.close()
    window.store.showRemoteHost = false
  }

  function listen () {
    setError('')
    setCode('')
    setStep('starting')
    peer.current = remotePeer((type, value) => {
      if (type === 'request') setViewer(value)
      if (type === 'closed') {
        setError(value)
        return setStep('idle')
      }
      setStep(type)
    })
    peer.current.listen(host, port)
  }

  if (step === 'connected') {
    return (
      <div className='remote-sharing' role='status'>
        <span>{e('Sharing desktop with')} {viewer}</span>
        <Button danger type='primary' icon={<StopOutlined />} onClick={stop}>{e('Stop sharing')}</Button>
      </div>
    )
  }

  const actions = (
    <Space>
      <Button onClick={stop}>{e(pending ? 'Decline' : 'cancel')}</Button>
      {idle && (
        <Button type='primary' disabled={!host || !port} onClick={listen}>
          {e('Start sharing')}
        </Button>
      )}
      {pending && (
        <Button
          type='primary' danger disabled={!/^\d{8}$/.test(code)}
          onClick={() => {
            setStep('approving')
            peer.current.approve(code)
          }}
        >
          {e('Allow control')}
        </Button>
      )}
    </Space>
  )

  return (
    <Modal open nativeDialog title={terminalRemoteLabel} width={460} onCancel={stop} maskClosable={false} footer={actions}>
      <div className='remote-host'>
        {idle && (
          <>
            <p>{e('Choose a LAN address for this computer. You must approve the other computer before it can see or control your primary display.')}</p>
            <div className='remote-address'>
              <label>{e('host')}
                <Select
                  value={host} aria-label='LAN address'
                  getPopupContainer={el => el.parentElement}
                  options={addresses.map(value => ({ value, label: value }))}
                  onChange={setHost}
                />
              </label>
              <label>{e('port')}
                <InputNumber aria-label='LAN port' min={1} max={65535} precision={0} value={port} onChange={setPort} />
              </label>
            </div>
            {error && <div role='alert'>{error}</div>}
          </>
        )}
        {step === 'starting' && <p>{e('Starting…')}</p>}
        {step === 'listening' && (
          <>
            <p>{e('On the other computer, open a new Electerm Remote bookmark with this address and port.')}</p>
            <strong className='remote-code'>{host}:{port}</strong>
            <p>{e('Waiting for one viewer. This invitation expires in 5 minutes.')}</p>
          </>
        )}
        {pending && (
          <>
            <p>{e('Request from')} <strong>{viewer}</strong></p>
            <p>{e('Allow this computer to see your primary display and control your mouse and keyboard?')}</p>
            <p>{e('Only allow someone you trust. Enter the 8-digit code shown on the other computer.')}</p>
            <Input
              aria-label='Pairing code' autoComplete='off' inputMode='numeric'
              value={code} onChange={ev => setCode(ev.target.value.replace(/\D/g, '').slice(0, 8))}
            />
          </>
        )}
        {['connecting', 'approving'].includes(step) && <p>{e('Connecting…')}</p>}
      </div>
    </Modal>
  )
}
