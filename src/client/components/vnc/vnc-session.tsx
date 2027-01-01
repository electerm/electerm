import { PureComponent, createRef } from 'react'
import type { RemoteControlOptions, RemoteSessionProps } from '../../types/remote-session'
import type { FileSession } from '../../types/socket'
import { createTerm } from '../terminal/terminal-apis'
import { graphicsSessionOptions } from '../../models/session.ts'
import { graphicsTarget } from '../terminal/terminal-transport.js'
import { handleErr } from '../../common/fetch'
import {
  statusMap
} from '../../common/constants'
import {
  Select
} from 'antd'
import {
  ReloadOutlined
} from '@ant-design/icons'
import message from '../common/message'
import Modal from '../common/modal'
import { copy, readClipboard } from '../../common/clipboard'
import VncForm from './vnc-form'
import { VncClipboardSync } from './clipboard-sync.ts'
import { credentialsFromProvider } from '../../common/credential-provider.tsx'
import { credentialOptions } from '../../common/credential-provider-utils.ts'
import RemoteFloatControl from '../common/remote-float-control'
import RemoteSessionShell from '../common/remote-session-shell'
import type RfbClient from '@novnc/novnc'
import type { Credentials, Events, Options, RemoteScreen } from '@novnc/novnc'
import './vnc.styl'

declare global {
  export interface Window {
    novnc?: { RFB: typeof RfbClient }
  }
}

// noVNC module imports — loaded dynamically
async function loadVncModule () {
  if (window.novnc) return window.novnc.RFB
  console.debug('[VNC-CLIENT] Loading noVNC module...')
  const mod = await import('@novnc/novnc')
  window.novnc = {
    RFB: mod.default
  }
  console.debug('[VNC-CLIENT] noVNC module loaded')
  return window.novnc.RFB
}

// noVNC keeps the reason a connection failed to itself: `_fail()` writes it to
// its own logger and the `disconnect` event carries only `{ clean }`, so a
// failed VNC connection is otherwise just a red status dot with no explanation.
// Keep the last reason so the UI can say what went wrong.
function captureFailure (rfb: RfbClient, onFail: (details: string) => void) {
  const fail = rfb._fail
  rfb._fail = function (details) {
    onFail(details)
    return fail.call(this, details)
  }
}

const { Option } = Select
const e = window.translate

// "Connection closed (code: 4000, reason: connect ECONNREFUSED …)" — the
// wrapper is noise once the reason itself is on screen
function shortReason (reason: string) {
  const m = /^Connection closed \(code: [0-9]+(?:, reason: (.*))?\)$/.exec(reason)
  return (m && m[1]) || reason
}

// "Unsupported security types" is only reachable when the server offers nothing
// the client implements — in practice RealVNC's RA2 (5), which no open-source
// client can do (the RealVNC Server on older Raspberry Pi OS images offers it,
// and nothing else). The type list alone is not actionable, so suggest the one
// thing that works. Empty when there is nothing specific to say.
function failureHint (reason: string) {
  const m = /Unsupported security types \(types: ([0-9,]+)\)/.exec(shortReason(reason))
  if (!m) {
    return ''
  }
  const ra2 = m[1].split(',').includes('5')
    ? "RealVNC's RA2 is not supported; "
    : ''
  return ra2 + 'enable "VNC password" authentication on the server.'
}

type ScreenId = string | number

interface State {
  types: string[]
  showConfirm: boolean
  loading: boolean
  name: string
  screens: (RemoteScreen & { id: ScreenId, name: string })[]
  currentScreen: ScreenId
  failure: string
}

export default class VncSession extends PureComponent<RemoteSessionProps, State> {
  declare viewSize?: { width: number, height: number }
  declare pid?: string
  declare port?: number
  declare channelLifetime?: AbortController
  declare rfb?: RfbClient
  declare timer?: ReturnType<typeof setTimeout>

  constructor (props: RemoteSessionProps) {
    super(props)
    this.state = {
      types: [],
      showConfirm: false,
      loading: false,
      name: '',
      screens: [],
      currentScreen: '0',
      failure: ''
    }
  }

  domRef = createRef<globalThis.HTMLDivElement>()

  clipboardSync = new VncClipboardSync({
    read: readClipboard,
    write: copy,
    getRfb: () => this.rfb
  })

  // why the last connection attempt failed, see captureFailure()
  vncFailureReason = ''

  componentDidMount () {
    this.remoteInit()
  }

  componentWillUnmount () {
    this.channelLifetime?.abort()
    this.clipboardSync.detach()
    this.rfb && this.rfb.disconnect()
    delete this.rfb
    clearTimeout(this.timer)
  }

  setStatus = (status: string) => {
    const id = this.props.tab?.id
    this.props.editTab(id, {
      status
    })
  }

  // fullscreen always fills the screen, the per tab setting only applies
  // windowed; the switch is not reachable in fullscreen anyway
  getFit = () => {
    if (this.props.fullscreen) {
      return true
    }
    const { scaleViewport = true } = this.props.tab
    return !!scaleViewport
  }

  // viewport box measured by the shell, used as the size hint for the server.
  // Falls back to the layout props before the first measurement.
  calcCanvasSize = () => {
    const { width, height } = this.viewSize || {}
    if (width && height) {
      return { width, height }
    }
    const { width: w, height: h } = this.props
    return {
      width: w - 10,
      height: h - 80
    }
  }

  handleViewportResize = (width: number, height: number) => {
    this.viewSize = { width, height }
    this.updateViewLayout()
  }

  buildWsUrl = (port: number | undefined, type = 'vnc', extra = '') => {
    const { host, tokenElecterm } = this.props.config
    const { id } = this.props.tab
    if (window.et.buildWsUrl) {
      return window.et.buildWsUrl(
        host,
        port,
        tokenElecterm,
        id,
        type,
        extra
      )
    }
    return `ws://${host}:${port}/${type}/${id}?token=${tokenElecterm}${extra}`
  }

  getControlProps = (options: RemoteControlOptions = {}) => {
    const {
      screens,
      currentScreen
    } = this.state
    const {
      fixedPosition = true,
      showExitFullscreen = true,
      className = ''
    } = options

    return {
      isFullScreen: this.props.fullscreen,
      onSendCtrlAltDel: this.handleSendCtrlAltDel,
      screens: screens.length > 1 ? screens : [],
      currentScreen,
      onSelectScreen: this.handleSelectScreen,
      fixedPosition,
      showExitFullscreen,
      className
    }
  }

  renderScreensSelect = () => {
    const {
      screens,
      currentScreen
    } = this.state
    if (screens.length <= 1) {
      return null
    }
    return (
      <Select
        value={currentScreen}
        onChange={this.handleSelectScreen}
        className='mg2r'
        popupMatchSelectWidth={false}
      >
        {
          screens.map(s => (
            <Option key={s.id} value={s.id}>{s.name}</Option>
          ))
        }
      </Select>
    )
  }

  remoteInit = async () => {
    this.channelLifetime?.abort()
    const lifetime = this.channelLifetime = new AbortController()
    this.setStatus(statusMap.processing)
    this.vncFailureReason = ''
    this.setState({
      loading: true,
      failure: ''
    })
    const { config } = this.props
    const { id } = this.props
    const tab = window.store.applyProfileToTabs(this.props.tab || {})
    // a bookmark that asks a password manager for its password, when it has
    // none saved: noVNC and the proxy both take it from here
    Object.assign(tab, credentialOptions(await credentialsFromProvider(tab), 'vnc'))
    const {
      viewOnly = false,
      scaleViewport = true,
      clipViewport = false,
      qualityLevel = 3, // 0-9, lower = faster performance
      compressionLevel = 1, // 0-9, lower = faster performance
      shared = true,
      showDotCursor = true, // show dot cursor when server sends no cursor image (common on Windows)
      username,
      password
    } = tab
    const opts = graphicsSessionOptions(tab, config, id)
    if (lifetime.signal.aborted) return
    const r: FileSession | undefined = await createTerm(opts, lifetime.signal)
      .catch(err => {
        const text = err.message
        handleErr({ message: text })
      })
    if (lifetime.signal.aborted) return
    this.setState({
      loading: false
    })
    if (!r) {
      this.setStatus(statusMap.error)
      return
    }
    const { pid, port } = r
    this.pid = pid
    this.port = port

    // Load VNC module if not already loaded
    let RFB
    try {
      RFB = await loadVncModule()
    } catch (e) {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      console.error('[VNC-CLIENT] Failed to load VNC module:', e)
      this.setState({ loading: false })
      this.setStatus(statusMap.error)
      return
    }

    const { width, height } = this.calcCanvasSize()
    if (lifetime.signal.aborted) return
    const channel = graphicsTarget(r, 'vnc', { width, height },
      () => this.buildWsUrl(port, 'vnc', `&width=${width}&height=${height}`))
    // noVNC sizes its own canvas (`_screen` fills whatever box it is mounted
    // into, the canvas is centered in it), so scaling is entirely driven by
    // `scaleViewport` plus the size of the mount node.
    const vncOpts: Options = {
      clipViewport,
      scaleViewport,
      viewOnly,
      qualityLevel, // JPEG quality 0-9, lower = faster
      compressionLevel, // Compression 0-9, lower = faster
      shared, // Allow shared connections
      credentials: {}
    }
    if (username) {
      vncOpts.credentials.username = username
    }
    if (password) {
      vncOpts.credentials.password = password
    }
    const rfb = new RFB(
      this.getDom()!,
      channel,
      vncOpts
    )
    captureFailure(rfb, reason => {
      this.vncFailureReason = reason
    })

    // Monkey patch _handleExtendedDesktopSize to capture screen info
    const originalHandleExtendedDesktopSize = rfb._handleExtendedDesktopSize
    rfb._handleExtendedDesktopSize = function () {
      try {
        // Wait for header
        if (this._sock.rQwait('ExtendedDesktopSize', 4)) {
          return false
        }

        const numberOfScreens = this._sock.rQpeek8()
        const bytes = 4 + (numberOfScreens * 16)
        if (this._sock.rQwait('ExtendedDesktopSize', bytes)) {
          return false
        }

        const firstUpdate = !this._supportsSetDesktopSize
        this._supportsSetDesktopSize = true

        if (firstUpdate) {
          this._requestRemoteResize()
        }

        const num = this._sock.rQshift8() // number-of-screens
        this._sock.rQskipBytes(3) // padding

        const screens = []
        for (let i = 0; i < num; i += 1) {
          const idBytes = this._sock.rQshiftBytes(4)
          const id = (idBytes[0] << 24 | idBytes[1] << 16 | idBytes[2] << 8 | idBytes[3]) >>> 0

          const x = this._sock.rQshift16() // x-position
          const y = this._sock.rQshift16() // y-position
          const w = this._sock.rQshift16() // width
          const h = this._sock.rQshift16() // height

          const flagsBytes = this._sock.rQshiftBytes(4)
          const flags = (flagsBytes[0] << 24 | flagsBytes[1] << 16 | flagsBytes[2] << 8 | flagsBytes[3]) >>> 0

          screens.push({ id, x, y, width: w, height: h, flags })

          if (i === 0) {
            this._screenID = idBytes
            this._screenFlags = flagsBytes
          }
        }

        // Store the screens in a custom property and dispatch event
        this.screens = screens
        this.dispatchEvent(new CustomEvent('screens', { detail: screens }))

        // Handle the resize feedback logic from original code
        if (this._FBU.x === 1 && this._FBU.y !== 0) {
          let msg = ''
          switch (this._FBU.y) {
            case 1: msg = 'Resize is administratively prohibited'; break
            case 2: msg = 'Out of resources'; break
            case 3: msg = 'Invalid screen layout'; break
            default: msg = 'Unknown reason'; break
          }
          console.warn('Server did not accept the resize request: ' + msg)
        } else {
          this._resize(this._FBU.width, this._FBU.height)
        }

        return true
      } catch (e) {
        console.error('Error in patched _handleExtendedDesktopSize', e)
        return originalHandleExtendedDesktopSize.call(this)
      }
    }

    // Monkey patch autoscale to support single screen scaling
    const originalAutoscale = rfb._display.autoscale
    rfb._display.autoscale = (containerWidth, containerHeight) => {
      const { currentScreen, screens } = this.state

      if (currentScreen === 'all' || !screens.length) {
        return originalAutoscale.call(rfb._display, containerWidth, containerHeight)
      }

      const screen = screens.find(s => s.id === currentScreen)
      if (!screen) {
        return originalAutoscale.call(rfb._display, containerWidth, containerHeight)
      }

      let scaleRatio = 1.0
      if (containerWidth > 0 && containerHeight > 0) {
        const targetAspectRatio = containerWidth / containerHeight
        const screenAspectRatio = screen.width / screen.height

        if (screenAspectRatio >= targetAspectRatio) {
          scaleRatio = containerWidth / screen.width
        } else {
          scaleRatio = containerHeight / screen.height
        }
      }
      rfb._display._rescale(scaleRatio)
    }

    rfb.addEventListener('connect', this.onConnect)
    rfb.addEventListener('disconnect', this.onDisconnect)
    rfb.addEventListener('credentialsrequired', this.onCredentialsrequired)
    rfb.addEventListener('securityfailure', this.onSecurityfailure)
    rfb.addEventListener('clipboard', this.onClipboard)
    rfb.addEventListener('bell', this.onBell)
    rfb.addEventListener('desktopname', this.onDesktopname)
    rfb.addEventListener('capabilities', this.onCapabilities)
    rfb.addEventListener('screens', this.onScreens)
    rfb.addEventListener('desktopsize', this.onDesktopsize)
    rfb.addEventListener('serververification', this.onSerververification)
    rfb.scaleViewport = this.getFit()
    rfb.clipViewport = clipViewport
    rfb.qualityLevel = qualityLevel
    rfb.compressionLevel = compressionLevel
    rfb.viewOnly = viewOnly
    rfb.showDotCursor = showDotCursor
    this.rfb = rfb
  }

  onConnect = () => {
    this.vncFailureReason = ''
    this.setStatus(statusMap.success)
    // Capture the remote desktop size from the RFB connection
    this.setState({
      loading: false,
      failure: ''
    })
    this.clipboardSync.attach(this.domRef.current)
  }

  onDesktopsize = () => {
  }

  onDisconnect = (event: CustomEvent<Events['disconnect']>) => {
    this.clipboardSync.detach()
    this.setStatus(statusMap.error)
    // a clean disconnect is the user closing the session, not a failure
    if (event?.detail?.clean) {
      return
    }
    const reason = this.vncFailureReason || 'connection closed'
    console.error('[VNC-CLIENT] connection failed:', reason)
    this.setState({
      failure: reason
    })
  }

  onSecurityfailure = (event: CustomEvent<Events['securityfailure']>) => {
    message.error('Security Failure: ' + event.detail?.reason)
  }

  onSerververification = (event: CustomEvent<Events['serververification']>) => {
    // RA2ne (RealVNC) authentication requires the client to approve
    // the server's public key before the handshake can proceed.
    // Auto-approve since the user explicitly initiated the connection.
    console.debug('[VNC-CLIENT] Server verification event, approving server:', event.detail?.type)
    this.rfb?.approveServer()
  }

  onOk = (res: Credentials) => {
    this.setState({
      showConfirm: false
    })
    this.rfb?.sendCredentials(res)
  }

  onCredentialsrequired = (event: CustomEvent<Events['credentialsrequired']>) => {
    this.setState({
      types: event.detail?.types || [],
      showConfirm: true
    })
  }

  renderForm (types = this.state.types) {
    return (
      <VncForm
        types={types}
        handleFinish={this.onOk}
      />
    )
  }

  onClipboard = (event: CustomEvent<Events['clipboard']>) => {
    this.clipboardSync.receive(event?.detail?.text)
  }

  onBell = () => {
    message.warning('Bell')
  }

  onDesktopname = (event: CustomEvent<Events['desktopname']>) => {
    this.setState({
      name: event?.detail?.name || ''
    })
    this.checkScreens()
  }

  onCapabilities = () => {
    setTimeout(this.checkScreens, 1000)
  }

  processScreens = (screens: RemoteScreen[]) => {
    if (!screens || !screens.length) {
      return []
    }
    return screens.map((s, i) => ({
      name: `Screen ${i + 1}`,
      ...s,
      id: s.id !== undefined ? s.id : i
    }))
  }

  onScreens = (event: CustomEvent<Events['screens']>) => {
    const screensData = event.detail
    if (screensData && screensData.length) {
      const screens = this.processScreens(screensData)
      this.setState({
        screens,
        currentScreen: screens[0].id
      })
    }
  }

  checkScreens = () => {
    // Attempt to detect screens from noVNC
    let screens = this.rfb?.screens
    if (!screens && this.rfb?.capabilities?.screens) {
      screens = this.rfb.capabilities.screens
    }

    if (screens && screens.length) {
      this.setState({
        screens: this.processScreens(screens)
      })
    }
  }

  componentDidUpdate (prevProps: RemoteSessionProps, prevState: State) {
    // viewport size changes are reported by the shell, the layout props are
    // stale in fullscreen so they are not used here
    if (
      prevProps.fullscreen !== this.props.fullscreen ||
      prevState.currentScreen !== this.state.currentScreen
    ) {
      this.updateViewLayout()
    }
  }

  updateViewLayout = () => {
    const { currentScreen, screens } = this.state
    const { clipViewport = false } = this.props.tab
    const container = this.domRef.current ? this.domRef.current.firstElementChild : null

    if (!this.rfb || !container) {
      return
    }

    // keep noVNC scaling in sync with our fit state, then re-run autoscale so
    // our patched single screen logic sees the new viewport size
    const fit = this.getFit()
    this.rfb.scaleViewport = fit
    this.rfb.clipViewport = clipViewport

    if (fit && this.rfb._display) {
      this.rfb._display.autoscale(container.clientWidth, container.clientHeight)
    }

    // Handle scrolling to the selected screen
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (currentScreen === 'all') {
        container.scrollTo(0, 0)
      } else {
        const screen = screens.find(s => s.id === currentScreen)
        if (screen && this.rfb) {
          const scale = this.rfb._display.scale
          container.scrollTo(screen.x * scale, screen.y * scale)
        }
      }
    }, 50)
  }

  handleSelectScreen = (id: ScreenId) => {
    this.setState({
      currentScreen: id
    })
    // updateViewLayout will be called by componentDidUpdate
  }

  getDom = () => {
    return this.domRef.current
  }

  handleReInit = () => {
    this.clipboardSync.detach()
    this.rfb?.disconnect()
    delete this.rfb
    this.remoteInit()
  }

  renderInfo () {
    const {
      name
    } = this.state
    const {
      host,
      port,
      username
    } = this.props.tab
    return (
      <span className='mg2l mg2r'>
        <b>{name}</b> {username}@{host}:{port}
      </span>
    )
  }

  handleSendCtrlAltDel = () => {
    this.rfb?.sendCtrlAltDel()
  }

  renderConfirm () {
    const {
      showConfirm
    } = this.state
    if (!showConfirm) {
      return null
    }
    const confirmProps = {
      title: e('credentialsRequired'),
      content: this.renderForm(['password']),
      footer: null,
      open: true
    }
    return (
      <Modal
        {...confirmProps}
      >
        {this.renderForm()}
      </Modal>
    )
  }

  // Reuses the terminal pane's centred "stopped" box. Inside the mount and not
  // beside it: in fit mode the shell stretches every direct child of the
  // viewport to 100%, which defeats the box's shrink-to-fit centring.
  renderFailure () {
    const { failure } = this.state
    if (!failure) {
      return null
    }
    const hint = failureHint(failure)
    return (
      <div className='terminal-session-stopped'>
        <div>{shortReason(failure)}</div>
        {hint ? <div className='mg1t'>{hint}</div> : null}
      </div>
    )
  }

  render () {
    const { loading } = this.state
    const floatProps = this.getControlProps()
    const inlineProps = this.getControlProps({
      fixedPosition: false,
      showExitFullscreen: false,
      className: 'mg1l'
    })
    const controlLeft = (
      <>
        <ReloadOutlined
          onClick={this.handleReInit}
          className='mg2r mg1l pointer'
        />
        {this.renderScreensSelect()}
        {this.renderInfo()}
      </>
    )
    const controlRight = (
      <>
        {this.props.fullscreenIcon()}
        <RemoteFloatControl {...inlineProps} />
      </>
    )
    return (
      <RemoteSessionShell
        loading={loading}
        fit={this.getFit()}
        wrapClassName='vnc-session-wrap'
        onViewportResize={this.handleViewportResize}
        controlLeft={controlLeft}
        controlRight={controlRight}
        floatControl={<RemoteFloatControl {...floatProps} />}
        overlay={this.renderConfirm()}
      >
        <div
          className='remote-session-fill vnc-session-mount'
          ref={this.domRef}
        >
          {this.renderFailure()}
        </div>
      </RemoteSessionShell>
    )
  }
}
