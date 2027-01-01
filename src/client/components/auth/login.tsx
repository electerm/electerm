import React, { useState, useEffect } from 'react'
import LogoElem from '../common/logo-elem.tsx'
import store from '../../store'
import { dismissLoading } from '../../common/dismiss-loading'
import {
  Spin
} from 'antd'
import message from '../common/message'
import {
  ArrowRightOutlined
} from '@ant-design/icons'
import Main from '../main/main.tsx'
import AppDrag from '../tabs/app-drag'
import WindowControl from '../tabs/window-control'
import './login.styl'
import Password from '../common/password'

const e = window.translate

window.store = store

export default function Login () {
  const [pass, setPass] = useState('')
  const [recoveryFile, setRecoveryFile] = useState<string | null | undefined>('')
  const [logined, setLogined] = useState(!window.pre.requireAuth)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    init()
  }, [])

  const init = async () => {
    if (!window.pre.requireAuth) {
      return
    }
    const globs = await window.pre.runGlobalAsync('init')
    window.et.globs = globs
    setRecoveryFile(globs.passwordRecoveryFile)
  }

  const handlePassChange = (e: React.ChangeEvent<globalThis.HTMLInputElement>) => {
    setPass(e.target.value)
  }

  const handleSubmit = () => {
    if (!pass) {
      return message.warning('password required')
    } else if (submitting) {
      return
    }
    login(pass)
    return undefined
  }

  const login = async (pass: string) => {
    setSubmitting(true)
    const r = await window.pre.runGlobalAsync('checkPassword', pass)
    if (r) {
      setLogined(true)
      setLoading(false)
    } else {
      message.error('Login failed')
      setLoading(false)
    }
    setSubmitting(false)
  }

  const renderAfter = () => {
    return (
      <ArrowRightOutlined
        className='mg1x pointer'
        onClick={handleSubmit}
      />
    )
  }

  const renderLogin = () => {
    return (
      <div className='login-wrap' ref={dismissLoading}>
        <AppDrag />
        <WindowControl
          store={window.store}
        />
        <div className='pd3 aligncenter'>
          <LogoElem />
          {!logined && recoveryFile && (
            <div role='alert' className='pd2'>
              Electerm could not read the app password file <code>{recoveryFile}</code>.
              {' '}Restore the file from a backup and reload, or quit all Electerm instances
              and launch Electerm with <code>--reset-app-password</code> to clear the local app password.
            </div>
          )}
          {!logined && (
            <div className='pd3 aligncenter'>
              <Password
                value={pass}
                readOnly={loading}
                onChange={handlePassChange}
                placeholder={e('password')}
                suffix={renderAfter()}
                onPressEnter={handleSubmit}
              />
            </div>
          )}
          <div className='aligncenter'>
            <Spin
              spinning={loading || logined}
            />
          </div>
        </div>
      </div>
    )
  }

  if (!logined) {
    return renderLogin()
  }
  return (
    <Main
      store={store}
      startupFallback={window.pre.requireAuth && renderLogin()}
    />
  )
}
