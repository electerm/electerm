import { useEffect, useRef, useState } from 'react'
import { auto } from 'manate/react'
import { Badge, Button, Input, InputNumber, Radio, Select, Space, Switch } from 'antd'
import { CopyOutlined, PlayCircleOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { electermRemoteWikiLink, terminalRemoteLabel } from '../../common/constants'
import HelpIcon from '../common/help-icon'
import { SettingsHeader, SettingsSection } from '../setting-panel/settings-layout'
import ActiveSessions from './active-sessions'
import RemoteQuickConnect from './remote-quick-connect'
import { savePreferences, setPassword, startHost, stopHost } from './host'
import { hostStatus } from './lan'
import './remote.styl'

const e = window.translate

function TemporaryPassword ({ endpoint }) {
  const [current, setCurrent] = useState(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let disposed = false
    let timer
    async function load (rotate) {
      setCurrent(null)
      try {
        const value = await window.pre.runGlobalAsync('remoteDesktop', 'temporaryPassword', null, rotate)
        if (disposed) return
        setCurrent(value)
        setError('')
        timer = setTimeout(() => load(false), Math.max(0, value.expiresAt - Date.now()))
      } catch (err) {
        if (!disposed) {
          setCurrent(null)
          setError(err.message)
        }
      }
    }
    load(refresh > 0)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [refresh])

  const copyLabel = e('Copy temporary password')
  const refreshLabel = e('Refresh temporary password')
  return (
    <>
      <label htmlFor='remote-temporary-password'><strong>{e('Temporary password')}</strong></label>
      <Space.Compact className='remote-password'>
        <Input
          id='remote-temporary-password' readOnly autoComplete='off'
          value={current?.password || ''} onFocus={ev => ev.target.select()}
        />
        <Button
          icon={<CopyOutlined />} title={copyLabel} aria-label={copyLabel}
          disabled={!current} onClick={() => copy(current.password)}
        />
        <Button
          icon={<ReloadOutlined />} title={refreshLabel} aria-label={refreshLabel}
          onClick={() => setRefresh(n => n + 1)}
        />
      </Space.Compact>
      {error && <span role='alert' className='settings-error'>{error}</span>}
      <span>{e('Refreshes every 30 minutes. You can reconnect with this password until it changes.')}</span>
      {endpoint && current && <RemoteQuickConnect {...endpoint} temporary={current.password} />}
    </>
  )
}

export default auto(function RemoteSettings () {
  const { preferences, step, error, passwordMode, savingPassword } = window.store.remoteHost
  const hasPassword = passwordMode !== 'temporary'
  const [password, setDraft] = useState('')
  const justSet = useRef('')
  const [addresses, setAddresses] = useState(null)
  const [addressError, setAddressError] = useState('')
  const [draftPort, setDraftPort] = useState()
  const [refresh, setRefresh] = useState(0)
  const idle = step === 'idle' || step === 'error'
  const connected = step === 'connected'
  const host = preferences?.host || addresses?.[0]
  const port = draftPort === undefined ? preferences?.port : draftPort
  const valid = addresses?.includes(host) && Number.isInteger(port) && port > 0 && port <= 65535
  const hidden = connected || step === 'connecting'
  const endpoint = valid && !hidden && !savingPassword && { host, port }
  const autoLabel = e('Start listening when Electerm opens')

  // Allow one-click copying right after setting a password. Keep it local
  // to this settings view and discard it before sharing the screen.
  useEffect(() => {
    if (hidden) justSet.current = ''
    return () => { justSet.current = '' }
  }, [hidden])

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

  async function changePassword (value) {
    if (await setPassword(value, passwordMode === 'both')) {
      justSet.current = value || ''
      setDraft('')
    }
  }

  function start () {
    save({ port })
    startHost()
  }

  const missing = host && addresses && !addresses.includes(host)
  return (
    <div className='preferences remote-settings'>
      <SettingsHeader title={terminalRemoteLabel} action={<HelpIcon link={electermRemoteWikiLink} />} />
      <SettingsSection>
        <div className='preferences-row'>
          <div role='status'>
            <Badge status={step === 'error' ? 'error' : connected ? 'success' : idle ? 'default' : 'processing'} />
            <strong>{e(hostStatus[step])}</strong>
          </div>
          {idle
            ? <Button type='primary' icon={<PlayCircleOutlined />} disabled={!preferences || !valid || savingPassword || !!password} onClick={start}>{e('Start sharing')}</Button>
            : <Button danger icon={<StopOutlined />} onClick={stopHost}>{e(connected ? 'Stop sharing' : 'Stop listening')}</Button>}
        </div>
        {!idle && (
          <div className='preferences-row stacked'>
            <strong className='remote-code'>{host}:{port}</strong>
            {step === 'listening' && <span>{e('On the other computer, use Quick Connect or an Electerm Remote bookmark. You can close Settings while you wait.')}</span>}
          </div>
        )}
        {(error || addressError || (idle && missing)) && (
          <div role='alert' className='preferences-row settings-error'>
            {addressError || (missing ? e('The saved LAN address is unavailable. Choose another address.') : error)}
          </div>
        )}
      </SettingsSection>
      <ActiveSessions />
      <SettingsSection title={e('password')}>
        <div className='preferences-row stacked'>
          {hasPassword && (
            <Radio.Group
              aria-label={e('Allowed passwords')} value={passwordMode}
              disabled={!idle || savingPassword}
              onChange={ev => setPassword(undefined, ev.target.value === 'both')}
            >
              <Radio value='static'>{e('Static password only')}</Radio>
              <Radio value='both'>{e('Static and temporary passwords')}</Radio>
            </Radio.Group>
          )}
          {passwordMode === 'static'
            ? <span>{e('Anyone with this password can connect whenever Electerm is listening.')}</span>
            : hidden
              ? <span>{e('Temporary password hidden while sharing.')}</span>
              : preferences && <TemporaryPassword endpoint={endpoint} />}
          {hasPassword && endpoint && <RemoteQuickConnect key={host + ':' + port} {...endpoint} justSet={justSet} />}
          {endpoint && <span>{e('Copied Quick Connect strings include the password. Share them privately.')}</span>}
          <span>{e('The viewer can see your primary display and control your keyboard and mouse without further approval.')}</span>
        </div>
        {idle && preferences && (
          <div className='preferences-row stacked'>
            <label htmlFor='remote-static-password'>{e(hasPassword ? 'New static password' : 'Set a static password for repeat access')}</label>
            <Space wrap>
              <Input.Password
                id='remote-static-password' className='remote-password' aria-label='Static password' autoComplete='new-password'
                placeholder={e('12–256 characters')}
                disabled={savingPassword} maxLength={256} value={password}
                onChange={ev => setDraft(ev.target.value)}
              />
              <Button
                disabled={savingPassword || password.trim().length < 12}
                onClick={() => changePassword(password)}
              >
                {e(hasPassword ? 'Change password' : 'Set static password')}
              </Button>
              {hasPassword && (
                <Button disabled={savingPassword} onClick={() => changePassword(null)}>
                  {e('Remove static password')}
                </Button>
              )}
            </Space>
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
    </div>
  )
})
