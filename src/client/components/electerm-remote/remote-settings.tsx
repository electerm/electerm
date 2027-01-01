import { limitNotice, serverLink } from './limits.ts'
import { useEffect, useState } from 'react'
import { auto } from '@electerm/manate/react'
import { Badge, Button, Input, InputNumber, Radio, Select, Space, Switch } from 'antd'
import { CopyOutlined, PlayCircleOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { maskIPv4 } from '../../common/is-ip.ts'
import { errorText } from '../../common/error-text.ts'
import * as remoteDesktop from '../../services/remote-desktop.ts'
import type { HostPreferences, RemoteDesktopReplies, RemoteInvitation } from '../../types/remote-desktop'
import { electermRemoteWikiLink, terminalRemoteLabel } from '../../common/constants'
import HelpIcon from '../common/help-icon'
import { SettingsHeader, SettingsSection } from '../setting-panel/settings-layout'
import { TrustedServers, VerifyServer } from './server-trust'
import ActiveSessions from './active-sessions'
import RemoteQuickConnect, { CopyField, type LanEndpoint } from './remote-quick-connect'
import { internetServer, savePreferences, setPassword, startHost, stopHost, trustHostServer } from './host'
import { characterRange, hostActionLabel, hostStatusLabel, passwordLabel } from './labels'
import './remote.styl'

const e = window.translate
const officialServer = 'remote.electerm.org'
const minPasswordLength = 12
const maxPasswordLength = 256

interface InvitationProps {
  invitation: RemoteInvitation | null
  server: string
  hideIP?: boolean
}

function InternetInvitation ({ invitation, server, hideIP }: InvitationProps) {
  const [preview, setPreview] = useState<{ server: string, link?: string | null, error?: string } | null>(null)
  useEffect(() => {
    if (invitation || !server) return
    let disposed = false
    const timer = setTimeout(async () => {
      try {
        const link = await remoteDesktop.staticLink(server)
        if (!disposed) setPreview({ server, link })
      } catch (err) {
        if (!disposed) setPreview({ server, error: errorText(err) })
      }
    }, 200)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [server, invitation])
  const current = preview?.server === server ? preview : null
  const link = invitation?.link || current?.link
  if (!link) return current?.error ? <span role='alert' className='settings-error'>{current.error}</span> : null
  const reusable = invitation?.mode !== 'temporary'
  const address = server === 'official' ? officialServer : hideIP ? maskIPv4(server) : server
  return (
    <SettingsSection title={invitation ? `${address} · ${invitation.seconds}s` : address}>
      <div className='preferences-row stacked'>
        <CopyField label={reusable ? e('remoteStaticLink') : e('quickConnect')} value={link} display={hideIP ? maskIPv4(link) : link} />
        {invitation?.password && <CopyField label={passwordLabel('temporary')} value={invitation.password} />}
        <span>
          {reusable && <>{e('remoteBookmarkLinkHint')} </>}
          {e('remoteSharePasswordHint')}
        </span>
      </div>
    </SettingsSection>
  )
}

function TemporaryPassword ({ endpoint }: { endpoint?: LanEndpoint }) {
  const [current, setCurrent] = useState<RemoteDesktopReplies['temporaryPassword'] | null>(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load (rotate: boolean) {
      setCurrent(null)
      try {
        const value = await remoteDesktop.temporaryPassword(rotate)
        if (disposed) return
        setCurrent(value)
        setError('')
        timer = setTimeout(() => load(false), Math.max(0, value.expiresAt - Date.now()))
      } catch (err) {
        if (!disposed) {
          setCurrent(null)
          setError(errorText(err))
        }
      }
    }
    load(refresh > 0)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [refresh])

  const label = passwordLabel('temporary')
  const copyLabel = `${e('copy')} · ${label}`
  const refreshLabel = `${e('refresh')} · ${label}`
  return (
    <>
      <label htmlFor='remote-temporary-password'><strong>{label}</strong></label>
      <Space.Compact className='remote-password'>
        <Input
          id='remote-temporary-password' readOnly autoComplete='off'
          value={current?.password || ''} onFocus={ev => ev.target.select()}
        />
        <Button
          icon={<CopyOutlined />} title={copyLabel} aria-label={copyLabel}
          disabled={!current} onClick={() => current && copy(current.password)}
        />
        <Button
          icon={<ReloadOutlined />} title={refreshLabel} aria-label={refreshLabel}
          onClick={() => setRefresh(n => n + 1)}
        />
      </Space.Compact>
      {error && <span role='alert' className='settings-error'>{error}</span>}
      {endpoint && current && <RemoteQuickConnect {...endpoint} temporary={current.password} />}
    </>
  )
}

export default auto(function RemoteSettings () {
  const { otherWindow, step } = window.store.remoteHost
  if (!otherWindow) return <HostSettings />
  return (
    <div className='preferences remote-settings'>
      <SettingsHeader title={terminalRemoteLabel} action={<HelpIcon link={electermRemoteWikiLink} />} />
      <SettingsSection>
        <div className='preferences-row'>
          <strong role='status'>{hostStatusLabel(step)} · in another window</strong>
          <Button onClick={() => remoteDesktop.showHost()}>Show host window</Button>
        </div>
      </SettingsSection>
      <ActiveSessions />
    </div>
  )
})

const HostSettings = auto(function HostSettings () {
  const { preferences: saved, listeningPreferences, step, error, passwordMode, savingPassword, invitation, verification, trustRevision } = window.store.remoteHost
  const preferences = listeningPreferences || saved
  const network = preferences?.network || 'lan'
  const customServer = preferences?.customServer || ''
  const internet = network !== 'lan'
  const hasPassword = passwordMode !== 'temporary'
  const [password, setDraft] = useState('')
  const [addresses, setAddresses] = useState<string[] | null>(null)
  const [addressError, setAddressError] = useState('')
  const [draftPort, setDraftPort] = useState<number | null>()
  const [refresh, setRefresh] = useState(0)
  const idle = step === 'idle' || step === 'error'
  const connected = step === 'connected'
  const host = preferences?.host || addresses?.[0]
  const { hideIP } = window.store.config
  const displayHost = hideIP ? maskIPv4(host) : host
  const port = draftPort === undefined ? preferences?.port : draftPort
  const validPort = typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535
  const server = internetServer(network, customServer)
  const endpoint = !internet && host && displayHost && addresses?.includes(host) && validPort ? { host, port, displayHost } : undefined
  const valid = internet ? !!server : !!endpoint
  const startupChanged = !!listeningPreferences && (
    !saved || network !== saved.network ||
    (internet ? server !== internetServer(saved.network, saved.customServer) : host !== saved.host || port !== saved.port)
  )
  const invalidServer = network === 'custom' && customServer && !server
  const hidden = connected || step === 'connecting'
  const autoLabel = e('remoteListenOnStart')
  const staticLabel = passwordLabel('static')
  const hostLabel = `${e('host')} (IPv4)`

  useEffect(() => { setDraftPort(undefined) }, [preferences?.port, network])

  useEffect(() => {
    let disposed = false
    remoteDesktop.addresses().then(list => {
      if (disposed) return
      setAddresses(list)
      setAddressError(list.length ? '' : e('remoteLanRequired'))
    }).catch((err: unknown) => {
      if (!disposed) setAddressError(errorText(err))
    })
    return () => { disposed = true }
  }, [refresh])

  function save (change: Partial<HostPreferences> = {}) {
    if (!saved) return
    const next = { ...saved, ...change }
    if (listeningPreferences) return savePreferences(next)
    // The port may have been edited while the old interface was unavailable.
    if (next.network === 'lan') {
      next.host = change.host || host || ''
      if (validPort) next.port = port
    }
    savePreferences(next)
    return undefined
  }

  async function changePassword (value: string | null) {
    if (await setPassword(value, passwordMode === 'both')) {
      setDraft('')
    }
  }

  function start () {
    if (!internet) save()
    startHost()
  }

  const missing = !internet && host && addresses && !addresses.includes(host)
  const serverError = invalidServer ? 'Enter an IPv4 address or hostname and an optional port.' : error
  const diagnostic = internet ? serverError : addressError || (missing ? e('remoteLanUnavailable') : error)
  return (
    <div className='preferences remote-settings'>
      <SettingsHeader title={terminalRemoteLabel} action={<HelpIcon link={electermRemoteWikiLink} />} />
      <SettingsSection>
        <div className='preferences-row stacked'>
          <Radio.Group
            aria-label={e('mode')} value={network} disabled={!idle || !preferences || savingPassword}
            onChange={ev => {
              setDraft('')
              Object.assign(window.store.remoteHost, { error: '', step: 'idle' })
              save({ network: ev.target.value })
            }}
          >
            <Radio.Button value='lan'>LAN</Radio.Button>
            <Radio.Button value='official'>{officialServer}</Radio.Button>
            <Radio.Button value='custom'>{e('remoteCustomServer')}</Radio.Button>
          </Radio.Group>
          {network === 'custom' && (
            <Input
              aria-label={e('remoteCustomServer')} placeholder='203.0.113.10:8443'
              value={customServer} disabled={!idle} maxLength={259} autoComplete='off'
              status={invalidServer ? 'error' : undefined}
              onChange={ev => save({ customServer: ev.target.value })}
            />
          )}
          {internet && typeof diagnostic === 'string' && (
            <Space>
              {network === 'official' && <span>5 min<HelpIcon link={electermRemoteWikiLink} /></span>}
              {serverLink()}
            </Space>
          )}
        </div>
        <div className='preferences-row'>
          <div role='status'>
            <Badge status={step === 'error' ? 'error' : connected ? 'success' : idle ? 'default' : 'processing'} />
            <strong>{hostStatusLabel(step)}</strong>
          </div>
          {idle
            ? <Button type='primary' icon={<PlayCircleOutlined />} disabled={!preferences || !valid || savingPassword || !!password} onClick={start}>{hostActionLabel('start', 'sharing')}</Button>
            : <Button danger icon={<StopOutlined />} onClick={stopHost}>{hostActionLabel('stop', connected ? 'sharing' : 'listening')}</Button>}
        </div>
        {verification && (
          <VerifyServer identity={verification} hideIP={hideIP} onTrust={trustHostServer} onCancel={stopHost} />
        )}
        {!idle && !internet && (
          <div className='preferences-row'>
            <strong className='remote-code'>{displayHost}:{port}</strong>
          </div>
        )}
        {diagnostic && (
          <div role='alert' className='preferences-row settings-error'>
            {typeof diagnostic === 'string' ? hideIP ? maskIPv4(diagnostic) : diagnostic : limitNotice(diagnostic)}
          </div>
        )}
        <div className='preferences-row'>
          <label className='preferences-label' htmlFor='remote-startup'>{autoLabel}</label>
          <div className='preferences-control'>
            <Switch
              id='remote-startup' aria-label={autoLabel} checked={!!saved?.autoStart}
              disabled={!saved || (!saved.autoStart && (!valid || startupChanged))}
              onChange={autoStart => save({ autoStart })}
            />
          </div>
        </div>
        {startupChanged && (
          <div className='preferences-row' role='note'>
            Another window changed the saved connection. Stop sharing to review the startup address.
          </div>
        )}
      </SettingsSection>
      <ActiveSessions />
      {internet && !hidden && (invitation || (idle && hasPassword && valid && !savingPassword)) && (
        <InternetInvitation key={trustRevision} invitation={invitation} server={server} hideIP={hideIP} />
      )}
      {network === 'custom' && idle && <TrustedServers revision={trustRevision} hideIP={hideIP} />}
      {preferences && !hidden && (
        <SettingsSection title={e('password')}>
          <div className='preferences-row stacked'>
            {hasPassword && (
              <Radio.Group
                aria-label={e('auth')} value={passwordMode}
                disabled={!idle || savingPassword}
                onChange={ev => setPassword(undefined, ev.target.value === 'both')}
              >
                <Radio value='static'>{staticLabel}</Radio>
                <Radio value='both'>{staticLabel} + {passwordLabel('temporary')}</Radio>
              </Radio.Group>
            )}
            {!internet && passwordMode !== 'static' && <TemporaryPassword endpoint={savingPassword ? undefined : endpoint} />}
          </div>
          {idle && (
            <div className='preferences-row stacked'>
              <label htmlFor='remote-static-password'>{staticLabel}</label>
              <Space wrap>
                <Input.Password
                  id='remote-static-password' className='remote-password' autoComplete='new-password'
                  placeholder={characterRange(minPasswordLength, maxPasswordLength)}
                  disabled={savingPassword} maxLength={maxPasswordLength} value={password}
                  onChange={ev => setDraft(ev.target.value)}
                />
                <Button
                  disabled={savingPassword || password.trim().length < minPasswordLength}
                  onClick={() => changePassword(password)}
                >
                  {e(hasPassword ? 'update' : 'savePassword')}
                </Button>
                {hasPassword && (
                  <Button danger aria-label={`${e('del')} · ${staticLabel}`} disabled={savingPassword} onClick={() => changePassword(null)}>
                    {e('del')}
                  </Button>
                )}
              </Space>
            </div>
          )}
        </SettingsSection>
      )}
      {!internet && (
        <SettingsSection title='LAN'>
          <div className='preferences-row'>
            <label className='preferences-label' htmlFor='remote-address'>{hostLabel}</label>
            <div className='preferences-control remote-address'>
              <Space.Compact block>
                <Select
                  id='remote-address' aria-label={hostLabel} value={host}
                  disabled={!idle || !preferences}
                  labelRender={() => displayHost} title={displayHost}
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
                id='remote-port' min={1} max={65535} precision={0}
                disabled={!idle || !preferences} value={port} onChange={setDraftPort}
                onBlur={() => { if (host && validPort && port !== preferences?.port) save() }}
              />
            </div>
          </div>
        </SettingsSection>
      )}
    </div>
  )
})
