import { useRef, useState } from 'react'
import { Button, Input, Space } from 'antd'
import { CopyOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { terminalRemoteType } from '../../common/constants'
import { REMOTE_PASSWORD_MASK } from '../../common/parse-quick-connect'
import { stringifyQuickConnect } from '../../common/quick-connect-string'

const e = window.translate

export default function RemoteQuickConnect ({ host, port, temporary, justSet }) {
  const [prompt, setPrompt] = useState(false)
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const input = useRef(null)
  const isStatic = temporary === undefined
  const label = e(isStatic ? 'Static Quick Connect string' : 'Temporary Quick Connect string')
  const copyLabel = e(isStatic ? 'Copy static Quick Connect string' : 'Copy temporary Quick Connect string')

  function format (password) {
    return stringifyQuickConnect({ type: terminalRemoteType, host, port, password })
  }

  function copyLink () {
    if (!isStatic) return copy(format(temporary))
    if (justSet.current) return copy(format(justSet.current))
    setPrompt(true)
    input.current?.focus()
  }

  function cancel () {
    setPrompt(false)
    setPassword('')
    setError('')
  }

  async function confirm () {
    if (checking || !password) return
    setChecking(true)
    try {
      const matches = await window.pre.runGlobalAsync('remoteDesktop', 'verifyStaticPassword', null, password)
      // The settings panel may have closed or sharing may have started.
      if (!input.current) return
      if (!matches) return setError(e('Incorrect static password.'))
      copy(format(password))
      cancel()
    } catch (err) {
      setError(err.message)
    } finally {
      setChecking(false)
    }
  }

  return (
    <>
      <span>{label}</span>
      <Space.Compact block className='remote-quick-connect'>
        <Input
          readOnly aria-label={label} autoComplete='off'
          value={format(isStatic ? REMOTE_PASSWORD_MASK : temporary)}
          onFocus={ev => ev.target.select()}
        />
        <Button icon={<CopyOutlined />} title={copyLabel} aria-label={copyLabel} onClick={copyLink} />
      </Space.Compact>
      {prompt && (
        <Space.Compact block>
          <Input
            autoFocus ref={input} type='password' autoComplete='off' maxLength={256}
            placeholder={e('Enter static password to copy')} aria-label={e('Enter static password to copy')}
            value={password} disabled={checking} onPressEnter={confirm}
            onChange={ev => { setPassword(ev.target.value); setError('') }}
          />
          <Button type='primary' disabled={!password} loading={checking} onClick={confirm}>{e('copy')}</Button>
          <Button disabled={checking} onClick={cancel}>{e('cancel')}</Button>
        </Space.Compact>
      )}
      {error && <span role='alert' className='settings-error'>{error}</span>}
    </>
  )
}
