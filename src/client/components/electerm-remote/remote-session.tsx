import message from '../common/message'
import { refs } from '../common/ref'
import { limitNotice } from './limits.ts'
import { PureComponent, createRef } from 'react'
import { Button, Input, Select, type InputRef } from 'antd'
import { BookOutlined, ReloadOutlined } from '@ant-design/icons'
import getInitItem from '../../common/init-setting-item'
import { settingMap, statusMap, terminalRemoteType } from '../../common/constants'
import type { ConnectionStatus } from '../../common/constants/connection'
import type { RemoteSessionProps } from '../../types/remote-session'
import { maskIPv4 } from '../../common/is-ip.ts'
import RemoteSessionShell from '../common/remote-session-shell'
import RemoteFloatControl from '../common/remote-float-control'
import { bindViewerInput } from './viewer-input'
import { VerifyServer } from './server-trust'
import { remotePeer, type PeerUpdate } from './peer'
import { remotePort } from './lan'
import { hostStatusLabel, videoQualityLabel } from './labels'
import { defaultQuality, isQuality, qualityOptions, type Quality } from './video-quality'
import './remote.styl'

const e = window.translate

type ViewerUpdate = PeerUpdate | [step: 'password']
interface ViewerState {
  event: ViewerUpdate
  quality: Quality | null
}

export default class RemoteSession extends PureComponent<RemoteSessionProps, ViewerState> {
  state: ViewerState = { event: ['connecting'], quality: null }
  video = createRef<globalThis.HTMLVideoElement>()
  password = createRef<InputRef>()
  peer?: ReturnType<typeof remotePeer>
  detach?: () => void

  componentDidMount () {
    if (this.props.tab.password) this.handleConnect(this.props.tab.password)
    else this.update('password')
  }

  componentWillUnmount () {
    refs.remove(`remote-viewer-${this.props.tab.id}`)
    this.detach?.()
    this.peer?.close()
  }

  handleConnect = (password?: string) => {
    if (!password || !this.video.current) return
    const { host = '', port = remotePort, id, remoteRoom, remoteFingerprint } = this.props.tab
    this.update('connecting')
    this.peer = remotePeer(this.update, this.video.current, id)
    refs.add(`remote-viewer-${id}`, this)
    this.peer.connect(host, port, password, remoteRoom, remoteFingerprint)
  }

  handleSaveBookmark = () => {
    const { host, port, remoteRoom, remoteFingerprint, videoQuality, swapCtrlCmd } = this.props.tab
    window.store.openBookmarkEdit({
      ...getInitItem([], settingMap.bookmarks),
      type: terminalRemoteType,
      host,
      port,
      remoteRoom,
      remoteFingerprint,
      videoQuality: videoQuality || defaultQuality,
      swapCtrlCmd: swapCtrlCmd === true
    })
  }

  handleQualityChange = (value: Quality) => this.peer?.send({ type: 'quality', value })

  update = (...event: ViewerUpdate) => {
    const [step, value] = event
    // Only hosts that understand quality requests reply. Older hosts keep
    // their original capture and the viewer omits the live selector.
    if (step === 'notice') return message.warning(limitNotice(value), 12)
    if (step === 'quality') return this.setState({ quality: value })
    let status: ConnectionStatus = statusMap.processing
    if (step === 'connected') {
      status = statusMap.success
      const { videoQuality, swapCtrlCmd } = this.props.tab
      this.handleQualityChange(isQuality(videoQuality) ? videoQuality : defaultQuality)
      if (this.video.current && this.peer) this.detach = bindViewerInput(this.video.current, this.peer, swapCtrlCmd === true)
    } else if (step === 'closed') {
      refs.remove(`remote-viewer-${this.props.tab.id}`)
      if (typeof value !== 'string') message.warning(limitNotice(value), 12)
      status = statusMap.error
      this.detach?.()
      this.detach = undefined
    }
    this.props.editTab(this.props.tab.id, { status })
    this.setState({ event, quality: null })
  }

  render () {
    const { tab, config, fullscreen, fullscreenIcon } = this.props
    const { event, quality } = this.state
    const [step, value] = event
    const connected = step === 'connected'
    const closed = step === 'closed'
    const controls = (
      <>
        {tab.remoteRoom?.length === 64 && tab.from !== settingMap.bookmarks && (
          <Button size='small' type='text' aria-label={e('newBookmark')} icon={<BookOutlined />} onClick={this.handleSaveBookmark}>
            {e('newBookmark')}
          </Button>
        )}
        {connected && quality && (
          <Select
            size='small' aria-label={videoQualityLabel()} title={videoQualityLabel()}
            value={quality} options={qualityOptions} onChange={this.handleQualityChange}
            popupMatchSelectWidth={false}
          />
        )}
        {!closed && step !== 'password' && (
          <Button size='small' type='text' onClick={() => this.peer?.close(e('disconnected'))}>
            {e('disconnect')}
          </Button>
        )}
        {fullscreenIcon()}
      </>
    )
    return (
      <RemoteSessionShell
        fit={connected}
        controlLeft={<span>{config.hideIP ? maskIPv4(tab.host) : tab.host}:{tab.port || remotePort}</span>}
        controlRight={controls}
        floatControl={<RemoteFloatControl isFullScreen={fullscreen} />}
      >
        <video
          ref={this.video} className='remote-video' hidden={!connected}
          autoPlay muted playsInline tabIndex={0} disablePictureInPicture
          aria-label='Electerm Remote'
        />
        {step === 'verifyServer' && (
          <VerifyServer
            identity={value} hideIP={config.hideIP}
            onTrust={pin => { this.update('connecting'); this.peer?.trust(pin) }}
            onCancel={() => this.peer?.close(e('disconnected'))}
          />
        )}
        {!connected && step !== 'verifyServer' && (
          <div className='remote-wait' role='status'>
            {closed && <span role='alert'>{typeof value === 'string' ? config.hideIP ? maskIPv4(value) : value : limitNotice(value)}</span>}
            {step === 'password' || closed
              ? (
                <>
                  <Input.Password
                    ref={this.password} aria-label={e('loginPassword')} autoComplete='off'
                    placeholder={e('loginPassword')}
                    onPressEnter={ev => this.handleConnect(ev.currentTarget.value)}
                  />
                  <Button
                    type='primary' icon={closed && <ReloadOutlined />}
                    onClick={() => this.handleConnect(this.password.current?.input?.value || tab.password)}
                  >
                    {e(closed ? 'retry' : 'connect')}
                  </Button>
                </>
                )
              : hostStatusLabel('connecting')}
          </div>
        )}
      </RemoteSessionShell>
    )
  }
}
