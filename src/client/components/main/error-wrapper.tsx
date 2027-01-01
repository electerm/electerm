import React from 'react'
import { dismissLoading } from '../../common/dismiss-loading'
import { FrownOutlined, ReloadOutlined, CopyOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import {
  logoPath1,
  packInfo,
  isMac,
  isWin
} from '../../common/constants'
import Link from '../common/external-link'
import { copy } from '../../common/clipboard'
import compare from '../../common/version-compare'

const e = window.translate
const version = packInfo.version
const os = isMac ? 'mac' : isWin ? 'windows' : 'linux'
const isVersion2OrAbove = compare(version, '2.0.0') >= 0

const userDataPath = {
  mac: '~/Library/Application\\ Support/electerm/users/default_user',
  linux: '~/.config/electerm/users/default_user',
  windows: 'C:\\Users\\your-user-name\\AppData\\Roaming\\electerm\\users\\default_user'
}

const troubleshootContent = {
  runInCommandLine: {
    mac: '/Applications/electerm.app/Contents/MacOS/electerm',
    linux: 'path/to/electerm',
    windows: 'path\\to\\electerm.exe'
  },
  clearConfig: {
    mac: isVersion2OrAbove
      ? `rm -rf ${userDataPath.mac}/electerm_data.db`
      : `rm -rf ${userDataPath.mac}/electerm.data.nedb`,
    linux: isVersion2OrAbove
      ? `rm -rf ${userDataPath.linux}/electerm_data.db`
      : `rm -rf ${userDataPath.linux}/electerm.data.nedb`,
    windows: isVersion2OrAbove
      ? `Delete ${userDataPath.windows}\\electerm_data.db`
      : `Delete ${userDataPath.windows}\\electerm.data.nedb`
  },
  backupData: {
    mac: `cp -r ${userDataPath.mac} ~/Desktop/electerm_backup_${Date.now()}`,
    linux: `cp -r ${userDataPath.linux} ~/Desktop/electerm_backup_${Date.now()}`,
    windows: `xcopy "${userDataPath.windows}\\*" "%USERPROFILE%\\Desktop\\electerm_backup_${Date.now()}" /E /I`
  }
}

type State = { hasError: false } | { hasError: true, error: Error }

export default class ErrorBoundary extends React.PureComponent<React.PropsWithChildren, State> {
  state: State = { hasError: false }

  componentDidCatch (error: Error) {
    console.error(error)
    this.setState({
      hasError: true,
      error
    })
  }

  handleReload = () => {
    window.location.reload()
  }

  renderIconCopy = (cmd: string) => {
    return (
      <CopyOutlined
        className='mg2l pointer'
        onClick={() => copy(cmd)}
      />
    )
  }

  renderTroubleShoot = () => {
    if (window.et.isWebApp) {
      return this.renderContacts()
    }
    return (
      <div className='pd1y wordbreak'>
        <h2>{e('troubleShoot')}</h2>
        <p>Electerm Version: {packInfo.version}, OS: {os}</p>
        {
          Object.entries(troubleshootContent).map(([k, v]) => {
            const cmd = v[os]
            return (
              <div className='pd1b' key={k}>
                <h3>{e(k)} {this.renderIconCopy(cmd)}</h3>
                <p><code>{cmd}</code></p>
              </div>
            )
          })
        }
        {this.renderContacts()}
      </div>
    )
  }

  renderContacts () {
    const {
      bugs: {
        url: bugReportLink
      }
    } = packInfo
    const bugUrl = `${bugReportLink}/new/choose`
    return (
      <>
        <div className='pd1b'>
          <Link to={bugUrl}>{e('bugReport')}</Link>
        </div>
        <div className='pd1b'>
          <span>Contact author: </span>
          <Link to='mailto:zxdong@gmail.com'>zxdong@gmail.com</Link>
        </div>
        <div className='pd3y'>
          <img
            src='https://electerm.org/electerm-wechat-group-qr.jpg'
            className='mwm-100'
            width={200}
          />
        </div>
      </>
    )
  }

  render () {
    if (this.state.hasError) {
      const { stack, message } = this.state.error
      return (
        <div className='pd3 error-wrapper' ref={dismissLoading}>
          <div className='pd2y'>
            <img src={logoPath1} className='iblock mwm-100' width={100} />
          </div>
          <h1>
            <FrownOutlined className='mg1r iblock' />
            <span className='iblock mg1r'>{e('error')}</span>
            <Button
              onClick={this.handleReload}
              icon={<ReloadOutlined />}
            >
              {e('reload')}
            </Button>
          </h1>
          <div className='pd1y'>{message}</div>
          <div className='pd1y'>{stack}</div>
          {
            this.renderTroubleShoot()
          }
        </div>
      )
    }
    return this.props.children
  }
}
