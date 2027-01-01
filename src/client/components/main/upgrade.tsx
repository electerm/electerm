import { PureComponent } from 'react'
import { CloseOutlined, MinusSquareOutlined, UpCircleOutlined } from '@ant-design/icons'
import { Button, Select, Space } from 'antd'
import { getLatestReleaseInfo, getLatestReleaseVersion, getDownloadUrl } from '../../common/update-check'
import compare from '../../common/version-compare'
import Link from '../common/external-link'
import {
  isMac,
  isWin,
  packInfo
} from '../../common/constants'
import { checkSkipSrc } from '../../common/check-skip-src'
import { errorText } from '../../common/error-text'
import type { ClientStore, StoreConfig } from '../../types/platform'
import { debounce } from 'lodash-es'
import newTerm from '../../common/new-terminal'
import Markdown from '../common/markdown'
import downloadMirrors from '../../common/download-mirrors'
import { refsStatic } from '../common/ref'
import updateMirrors from '../../common/update-mirrors.json'
import './upgrade.styl'

const e = window.translate
const {
  homepage
} = packInfo

const downloadMirrorList = Object.keys(updateMirrors)

type Props = Pick<ClientStore, 'installSrc' | 'upgradeInfo'> & Pick<StoreConfig, 'skipVersion'>
interface State {
  mirror: 'auto' | keyof typeof updateMirrors
}

export default class Upgrade extends PureComponent<Props, State> {
  readonly id = 'upgrade'
  declare cleanupTimer?: ReturnType<typeof setInterval>

  state: State = {
    mirror: window.et.downloadUpgradeFromBrowser ? 'gh-proxy' : 'auto'
  }

  componentDidMount () {
    if (window.et.disableUpgradeCheck) {
      return
    }
    refsStatic.add(this.id, this)
    this.cleanupTimer = setInterval(() => {
      const { noUpdateMessageExpires } = window.store.upgradeInfo
      if (noUpdateMessageExpires && Date.now() > noUpdateMessageExpires) {
        window.store.upgradeInfo.noUpdateMessage = ''
        window.store.upgradeInfo.noUpdateMessageExpires = 0
      }
    }, 1000)
  }

  componentWillUnmount () {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
    }
  }

  appUpdateCheck = (isManual?: boolean) => {
    this.getLatestRelease(isManual)
  }

  changeProps = (update: Props['upgradeInfo']) => {
    Object.assign(
      window.store.upgradeInfo, update
    )
  }

  handleMinimize = () => {
    this.changeProps({
      showUpgradeModal: false
    })
    window.store.focus()
  }

  handleClose = () => {
    window.store.upgradeInfo = {}
  }

  handleMirrorChange = (mirror: State['mirror']) => {
    this.setState({
      mirror
    })
  }

  cancel = () => window.pre.runGlobalAsync('cancelDesktopUpdate')

  doUpgrade = debounce(async () => {
    const { installSrc } = this.props
    if (!isMac && !isWin && installSrc === 'npm') {
      return window.store.addTab(
        {
          ...newTerm(),
          runScripts: [
            {
              script: 'npm install -g electerm',
              delay: 500
            }
          ]
        }
      )
    }
    if (window.et.downloadUpgradeFromBrowser) {
      const { releaseInfo } = this.props.upgradeInfo
      const downloadUrl = getDownloadUrl(releaseInfo?.browserDownloadUrl, this.state.mirror)
      if (downloadUrl) {
        window.openLink(downloadUrl)
      }
      return
    }
    this.changeProps({
      upgrading: true
    })
    try {
      const installed = await window.pre.runGlobalAsync('startDesktopUpdate', {
        language: window.store.config.language || window.initLanguage,
        tag: this.props.upgradeInfo.remoteVersion,
        mirror: this.state.mirror,
        proxy: window.store.getProxySetting()
      })
      if (installed) this.handleClose()
    } catch (err) {
      this.changeProps({ error: errorText(err) })
    } finally {
      this.changeProps({ upgrading: false })
    }
    return undefined
  }, 100)

  handleSkipVersion = () => {
    window.store.setConfig({
      skipVersion: this.props.upgradeInfo.remoteVersion
    })
    this.handleClose()
  }

  getLatestRelease = async (isManual = false) => {
    const { installSrc } = this.props
    if (checkSkipSrc(installSrc)) {
      return
    }
    this.changeProps({
      checkingRemoteVersion: true,
      error: ''
    })
    const releaseVer = await getLatestReleaseVersion()
    this.changeProps({
      checkingRemoteVersion: false
    })
    if (!releaseVer) {
      return this.changeProps({
        error: 'Can not get version info'
      })
    }
    const { skipVersion = 'v0.0.0' } = this.props
    const currentVer = 'v' + window.et.version.split('-')[0]
    const latestVer = releaseVer.tag_name
    if (!isManual && compare(skipVersion, latestVer) >= 0) {
      return
    }
    const shouldUpgrade = compare(currentVer, latestVer) < 0
    if (!shouldUpgrade) {
      if (isManual) {
        this.changeProps({
          noUpdateMessage: e('noNeed'),
          noUpdateMessageExpires: Date.now() + 3000
        })
      }
      return
    }
    const canAutoUpgrade = installSrc || isWin || isMac
    let releaseInfo
    if (canAutoUpgrade) {
      releaseInfo = await getLatestReleaseInfo()
    }
    this.changeProps({
      shouldUpgrade,
      releaseInfo,
      remoteVersion: latestVer,
      canAutoUpgrade,
      showUpgradeModal: true
    })
  }

  renderError = (err: string) => {
    return (
      <div className='upgrade-panel'>
        <div className='upgrade-panel-title fix'>
          <span className='fleft'>
            {e('fail')}: {err}
          </span>
          <span className='fright'>
            <CloseOutlined className='pointer font16 close-upgrade-panel' onClick={this.handleClose} />
          </span>
        </div>
        <div className='upgrade-panel-body'>
          You can visit
          <Link
            to={homepage}
            className='mg1x'
          >{homepage}
          </Link> to download new version.
        </div>
      </div>
    )
  }

  renderChangeLog = () => {
    const {
      releaseInfo
    } = this.props.upgradeInfo
    if (!releaseInfo) {
      return null
    }
    return (
      <div className='pd1t'>
        <div className='bold'>Changelog:</div>
        <Markdown text={releaseInfo.body} />
        <Link
          to={packInfo.releases}
        >{e('moreChangeLog')}
        </Link>
      </div>
    )
  }

  renderSkipVersion = () => {
    return (
      <Button
        onClick={this.handleSkipVersion}
        icon={<CloseOutlined />}
        className='mg1l mg1b'
      >
        {e('skipThisVersion')}
      </Button>
    )
  }

  renderLinks = () => {
    return (
      <div>
        <p>
          {e('manuallyDownloadFrom')}:
          {
            downloadMirrors.map((d) => {
              return (
                <Link to={d.url} className='mg1l' key={d.url}>{d.name}</Link>
              )
            })
          }
        </p>
        {this.renderChangeLog()}
      </div>
    )
  }

  renderMirrorSelector = () => {
    return (
      <Select
        value={this.state.mirror}
        onChange={this.handleMirrorChange}
        getPopupContainer={() => document.body}
        size='small'
        style={{ height: 32 }}
        popupMatchSelectWidth={false}
      >
        {!window.et.downloadUpgradeFromBrowser && <Select.Option value='auto'>Auto (speed test)</Select.Option>}
        {downloadMirrorList.map((opt) => (
          <Select.Option key={opt} value={opt}>{opt}</Select.Option>
        ))}
      </Select>
    )
  }

  renderUpgradeButton = () => {
    const { upgrading, checkingRemoteVersion } = this.props.upgradeInfo
    if (upgrading) {
      return (
        <Button
          type='primary'
          icon={<UpCircleOutlined />}
          loading={checkingRemoteVersion}
          disabled={checkingRemoteVersion}
          onClick={() => this.cancel()}
          className='mg1b'
        >
          <span>{`${e('upgrading')}... ${e('cancel')}`}</span>
        </Button>
      )
    }
    return (
      <Space.Compact>
        {this.renderMirrorSelector()}
        <Button
          type='primary'
          icon={<UpCircleOutlined />}
          loading={checkingRemoteVersion}
          disabled={checkingRemoteVersion}
          onClick={() => this.doUpgrade()}
          className='mg1b'
        >
          {e('upgrade')}
        </Button>
      </Space.Compact>
    )
  }

  renderUpgradeContent = () => {
    const { installSrc } = this.props
    const skip = checkSkipSrc(installSrc)
    if (skip) {
      return this.renderLinks()
    }
    return (
      <div>
        {this.renderUpgradeButton()}
        {this.renderSkipVersion()}
        <div className='pd1t'>
          {this.renderLinks()}
        </div>
      </div>
    )
  }

  renderUpgradePanel = () => {
    const { remoteVersion, releaseInfo, showUpgradeModal } = this.props.upgradeInfo
    const cls = showUpgradeModal
      ? 'animate upgrade-panel'
      : 'animate upgrade-panel upgrade-panel-hide'
    return (
      <div className={cls}>
        <div className='upgrade-panel-title fix'>
          <span className='fleft'>
            {e('newVersion')} <b>{remoteVersion}{releaseInfo?.date ? ` [${releaseInfo.date}]` : ''}</b>
          </span>
          <span className='fright'>
            <MinusSquareOutlined className='pointer font16 close-upgrade-panel' onClick={this.handleMinimize} />
          </span>
        </div>
        <div className='upgrade-panel-body'>
          {this.renderUpgradeContent()}
        </div>
      </div>
    )
  }

  render () {
    const { shouldUpgrade, checkingRemoteVersion, error } = this.props.upgradeInfo
    if (error) {
      return this.renderError(error)
    }
    if (!shouldUpgrade) {
      return null
    }
    if (checkingRemoteVersion) {
      return null
    }
    return this.renderUpgradePanel()
  }
}
