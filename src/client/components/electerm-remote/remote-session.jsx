import { PureComponent, createRef } from 'react'
import { Button } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { statusMap } from '../../common/constants'
import RemoteSessionShell from '../common/remote-session-shell'
import RemoteFloatControl from '../common/remote-float-control'
import { bindViewerInput } from './viewer-input'
import { remotePeer } from './peer'
import { remotePort } from './lan'
import './remote.styl'

const e = window.translate

export default class RemoteSession extends PureComponent {
  state = { step: 'connecting' }
  video = createRef()

  componentDidMount () {
    this.handleConnect()
  }

  componentWillUnmount () {
    this.detach?.()
    this.peer?.close()
  }

  handleConnect = () => {
    const { host, port = remotePort } = this.props.tab
    this.update('connecting')
    this.peer = remotePeer(this.update, this.video.current)
    this.peer.connect(host, port)
  }

  update = (step, value) => {
    let status = statusMap.processing
    if (step === 'connected') {
      status = statusMap.success
      this.detach = bindViewerInput(this.video.current, this.peer)
    } else if (step === 'closed') {
      status = statusMap.error
      this.detach?.()
      this.detach = null
    }
    this.props.editTab(this.props.tab.id, { status })
    this.setState({ step, value })
  }

  render () {
    const { tab, fullscreen, fullscreenIcon } = this.props
    const { step, value } = this.state
    const connected = step === 'connected'
    const closed = step === 'closed'
    const controls = (
      <>
        {!closed && (
          <Button size='small' type='text' onClick={() => this.peer.close(e('Disconnected'))}>
            {e('disconnect')}
          </Button>
        )}
        {fullscreenIcon()}
      </>
    )
    return (
      <RemoteSessionShell
        fit
        controlLeft={<span>{tab.host}:{tab.port || remotePort}</span>}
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
            {closed
              ? (
                <>
                  <span>{value}</span>
                  <Button icon={<ReloadOutlined />} onClick={this.handleConnect}>{e('reconnect')}</Button>
                </>
                )
              : step === 'code'
                ? (
                  <>
                    <span>{e('Enter this code on the computer you want to control.')}</span>
                    <strong className='remote-code'>{value}</strong>
                    <span>{e('Waiting for approval…')}</span>
                  </>
                  )
                : e('Connecting…')}
          </div>
        )}
      </RemoteSessionShell>
    )
  }
}
