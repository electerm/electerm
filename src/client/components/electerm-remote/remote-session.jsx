import { PureComponent, createRef } from 'react'
import { Button, Input, Select } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { statusMap } from '../../common/constants'
import { maskIPv4 } from '../../common/is-ip.js'
import RemoteSessionShell from '../common/remote-session-shell'
import RemoteFloatControl from '../common/remote-float-control'
import { bindViewerInput } from './viewer-input'
import { remotePeer } from './peer'
import { remotePort } from './lan'
import { hostStatusLabel, videoQualityLabel } from './labels'
import { defaultQuality, isQuality, qualityOptions } from './video-quality'
import './remote.styl'

const e = window.translate

export default class RemoteSession extends PureComponent {
  state = { step: 'connecting' }
  video = createRef()
  password = createRef()

  componentDidMount () {
    if (this.props.tab.password) this.handleConnect(this.props.tab.password)
    else this.update('password')
  }

  componentWillUnmount () {
    this.detach?.()
    this.peer?.close()
  }

  handleConnect = (password) => {
    if (!password) return
    const { host, port = remotePort } = this.props.tab
    this.update('connecting')
    this.peer = remotePeer(this.update, this.video.current, this.props.tab.id)
    this.peer.connect(host, port, password, this.props.tab.remoteRoom)
  }

  handleQualityChange = value => this.peer.send({ type: 'quality', value })

  update = (step, value) => {
    // Only hosts that understand quality requests reply. Older hosts keep
    // their original capture and the viewer omits the live selector.
    if (step === 'quality') return this.setState({ quality: value })
    let status = statusMap.processing
    if (step === 'connected') {
      status = statusMap.success
      const { videoQuality, swapCtrlCmd } = this.props.tab
      this.handleQualityChange(isQuality(videoQuality) ? videoQuality : defaultQuality)
      this.detach = bindViewerInput(this.video.current, this.peer, swapCtrlCmd === true)
    } else if (step === 'closed') {
      status = statusMap.error
      this.detach?.()
      this.detach = null
    }
    this.props.editTab(this.props.tab.id, { status })
    this.setState({ step, value, quality: null })
  }

  render () {
    const { tab, config, fullscreen, fullscreenIcon } = this.props
    const { step, value, quality } = this.state
    const connected = step === 'connected'
    const closed = step === 'closed'
    const controls = (
      <>
        {connected && quality && (
          <Select
            size='small' aria-label={videoQualityLabel()} title={videoQualityLabel()}
            value={quality} options={qualityOptions} onChange={this.handleQualityChange}
            popupMatchSelectWidth={false}
          />
        )}
        {!closed && step !== 'password' && (
          <Button size='small' type='text' onClick={() => this.peer.close(e('disconnected'))}>
            {e('disconnect')}
          </Button>
        )}
        {fullscreenIcon()}
      </>
    )
    return (
      <RemoteSessionShell
        fit
        controlLeft={<span>{config.hideIP ? maskIPv4(tab.host) : tab.host}:{tab.port || remotePort}</span>}
        controlRight={controls}
        floatControl={<RemoteFloatControl isFullScreen={fullscreen} />}
      >
        <video
          ref={this.video} className='remote-video' hidden={!connected}
          autoPlay muted playsInline tabIndex={0} disablePictureInPicture
          aria-label='Electerm Remote'
        />
        {!connected && (
          <div className='remote-wait' role='status'>
            {closed && <span>{config.hideIP ? maskIPv4(value) : value}</span>}
            {step === 'password' || closed
              ? (
                <>
                  <Input.Password
                    ref={this.password} aria-label={e('loginPassword')} autoComplete='off'
                    placeholder={e('loginPassword')}
                    onPressEnter={ev => this.handleConnect(ev.target.value)}
                  />
                  <Button
                    type='primary' icon={closed && <ReloadOutlined />}
                    onClick={() => this.handleConnect(this.password.current.input.value || tab.password)}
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
