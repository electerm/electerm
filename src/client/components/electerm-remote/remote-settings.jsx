import { useEffect, useState } from 'react'
import { auto } from 'manate/react'
import { Badge, Button, InputNumber, Select, Space, Switch } from 'antd'
import { PlayCircleOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import { terminalRemoteLabel } from '../../common/constants'
import { SettingsHeader, SettingsSection } from '../setting-panel/settings-layout'
import { savePreferences, startHost, stopHost } from './host'
import { hostStatus } from './lan'
import './remote.styl'

const e = window.translate

export default auto(function RemoteSettings () {
  const { preferences, step, viewer, error } = window.store.remoteHost
  const [addresses, setAddresses] = useState(null)
  const [addressError, setAddressError] = useState('')
  const [draftPort, setDraftPort] = useState()
  const [refresh, setRefresh] = useState(0)
  const idle = step === 'idle' || step === 'error'
  const connected = step === 'connected'
  const host = preferences?.host || addresses?.[0]
  const port = draftPort === undefined ? preferences?.port : draftPort
  const valid = addresses?.includes(host) && port > 0 && port <= 65535
  const autoLabel = e('Start listening when Electerm opens')

  useEffect(() => {
    let disposed = false
    window.pre.runGlobalAsync('remoteDesktop', 'addresses').then(list => {
      if (disposed) return
      setAddresses(list)
      setAddressError(list.length ? '' : e('Connect this computer to a LAN with a private IPv4 address.'))
    }).catch(err => {
      if (!disposed) setAddressError(err.message)
    })
    return () => { disposed = true }
  }, [refresh])

  function save (change) {
    savePreferences({ ...preferences, host, ...change })
  }

  function start () {
    save({ port })
    startHost()
  }

  const missing = host && addresses && !addresses.includes(host)
  return (
    <div className='preferences remote-settings'>
      <SettingsHeader title={terminalRemoteLabel} />
      <SettingsSection>
        <div className='preferences-row'>
          <div role='status'>
            <Badge status={step === 'error' ? 'error' : connected ? 'success' : idle ? 'default' : 'processing'} />
            <strong>{e(hostStatus[step])}</strong>
            {connected && <span> · {viewer}</span>}
          </div>
          {idle
            ? <Button type='primary' icon={<PlayCircleOutlined />} disabled={!preferences || !valid} onClick={start}>{e('Start sharing')}</Button>
            : <Button danger icon={<StopOutlined />} onClick={stopHost}>{e(connected ? 'Stop sharing' : 'Stop listening')}</Button>}
        </div>
        {!idle && (
          <div className='preferences-row stacked'>
            <strong className='remote-code'>{host}:{port}</strong>
            {step === 'listening' && <span>{e('On the other computer, open an Electerm Remote bookmark with this address and port. You can close Settings while you wait.')}</span>}
          </div>
        )}
        {(error || addressError || (idle && missing)) && (
          <div role='alert' className='preferences-row settings-error'>
            {addressError || (missing ? e('The saved LAN address is unavailable. Choose another address.') : error)}
          </div>
        )}
      </SettingsSection>
      <SettingsSection title={e('Connection')}>
        <div className='preferences-row'>
          <label className='preferences-label' htmlFor='remote-address'>{e('LAN address')}</label>
          <div className='preferences-control remote-address'>
            <Space.Compact block>
              <Select
                id='remote-address' aria-label='LAN address' value={host}
                disabled={!idle || !preferences}
                options={(addresses || []).map(value => ({ value, label: value }))}
                onChange={host => save({ host })}
              />
              <Button
                aria-label={e('refresh')} icon={<ReloadOutlined />} disabled={!idle}
                onClick={() => setRefresh(n => n + 1)}
              />
            </Space.Compact>
          </div>
        </div>
        <div className='preferences-row'>
          <label className='preferences-label' htmlFor='remote-port'>{e('port')}</label>
          <div className='preferences-control'>
            <InputNumber
              id='remote-port' aria-label='LAN port' min={1} max={65535} precision={0}
              disabled={!idle || !preferences} value={port} onChange={setDraftPort}
              onBlur={() => { if (valid && port !== preferences.port) save({ port }) }}
            />
          </div>
        </div>
        <div className='preferences-row'>
          <label className='preferences-label' htmlFor='remote-startup'>{autoLabel}</label>
          <div className='preferences-control'>
            <Switch
              id='remote-startup' aria-label={autoLabel} checked={!!preferences?.autoStart}
              disabled={!preferences || (!valid && !preferences.autoStart)}
              onChange={autoStart => save({ autoStart, port: valid ? port : preferences.port })}
            />
          </div>
        </div>
      </SettingsSection>
      <p>{e('Each viewer needs your approval and a new pairing code before they can see and control your primary display.')}</p>
    </div>
  )
})
