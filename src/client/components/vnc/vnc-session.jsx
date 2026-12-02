import { PureComponent, createRef } from 'react'
import { createTerm } from '../terminal/terminal-apis'
import { graphicsTarget } from '../terminal/terminal-transport.js'
import deepCopy from 'json-deep-copy'
import clone from '../../common/to-simple-obj'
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
import { credentialsFromProvider } from '../../common/credential-provider.jsx'
import { credentialOptions } from '../../common/credential-provider-utils.js'
import RemoteFloatControl from '../common/remote-float-control'
import RemoteSessionShell from '../common/remote-session-shell'
import './vnc.styl'

// noVNC module imports — loaded dynamically
async function loadVncModule () {
  if (window.novnc) return
  console.debug('[VNC-CLIENT] Loading noVNC module...')
  const mod = await import('@novnc/novnc')
  window.novnc = {
    RFB: mod.default
  }
  console.debug('[VNC-CLIENT] noVNC module loaded')
}

// noVNC keeps the reason a connection failed to itself: `_fail()` writes it to
// its own logger and the `disconnect` event carries only `{ clean }`, so a
// failed VNC connection is otherwise just a red status dot with no explanation.
// Keep the last reason so the UI can say what went wrong.
function captureFailure (rfb, onFail) {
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
function shortReason (reason) {
  const m = /^Connection closed \(code: [0-9]+(?:, reason: (.*))?\)$/.exec(reason)
  return (m && m[1]) || reason
}

// "Unsupported security types" is only reachable when the server offers nothing
// the client implements — in practice RealVNC's RA2 (5), which no open-source
// client can do (the RealVNC Server on older Raspberry Pi OS images offers it,
// and nothing else). The type list alone is not actionable, so suggest the one
// thing that works. Empty when there is nothing specific to say.
function failureHint (reason) {
  const m = /Unsupported security types \(types: ([0-9,]+)\)/.exec(shortReason(reason))
  if (!m) {
    return ''
  }
  const ra2 = m[1].split(',').includes('5')
    ? "RealVNC's RA2 is not supported; "
    : ''
  return ra2 + 'enable "VNC password" authentication on the server.'
}

export default class VncSession extends PureComponent {
  constructor (props) {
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

  domRef = createRef()

  // clipboard sync state (local -> remote direction)
  lastClip = null
  vncViewOnly = false
  // why the last connection attempt failed, see captureFailure()
  vncFailureReason = ''

  componentDidMount () {
    this.remoteInit()
  }

  componentWillUnmount () {
    this.channelLifetime?.abort()
    this._detachClipboardSync()
    this.rfb && this.rfb.disconnect()
    delete this.rfb
    clearTimeout(this.timer)
  }

  setStatus = status => {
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

  handleViewportResize = (width, height) => {
    this.viewSize = { width, height }
    this.updateViewLayout()
  }

  buildWsUrl = (port, type = 'vnc', extra = '') => {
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

  getControlProps = (options = {}) => {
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

  remoteInit = async (term = this.term) => {
    this.channelLifetime?.abort()
    const lifetime = this.channelLifetime = new AbortController()
    this.vncFailureReason = ''
    this.setState({
      loading: true,
      failure: ''
    })
    const { config } = this.props
    const { id } = this.props
    const tab = window.store.applyProfileToTabs(deepCopy(this.props.tab || {}))
    // a bookmark that asks a password manager for its password, when it has
    // none saved: noVNC and the proxy both take it from here
    Object.assign(tab, credentialOptions(await credentialsFromProvider(tab), 'vnc'))
    const {
      type,
      term: terminalType,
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
    const opts = clone({
      term: terminalType || config.terminalType,
      tabId: id,
      uid: tab.id,
      srcTabId: tab.id,
      termType: type,
      ...tab
    })
    if (lifetime.signal.aborted) return
    const r = await createTerm(opts, lifetime.signal)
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
    this.setStatus(statusMap.success)
    const { pid, port } = r
    this.pid = pid
    this.port = port

    // Load VNC module if not already loaded
    try {
      await loadVncModule()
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
    const vncOpts = {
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
    const RFB = window.novnc.RFB
    const rfb = new RFB(
      this.getDom(),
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

    const events = [
      'connect',
      'disconnect',
      'credentialsrequired',
      'securityfailure',
      'clipboard',
      'bell',
      'desktopname',
      'capabilities',
      'screens',
      'desktopsize',
      'serververification'
    ]
    for (const event of events) {
      rfb.addEventListener(event, this[`on${window.capitalizeFirstLetter(event)}`])
    }
    rfb.scaleViewport = this.getFit()
    rfb.clipViewport = clipViewport
    rfb.qualityLevel = qualityLevel
    rfb.compressionLevel = compressionLevel
    rfb.viewOnly = viewOnly
    rfb.showDotCursor = showDotCursor
    this.vncViewOnly = viewOnly
    this.rfb = rfb
  }

  onConnect = (event) => {
    this.vncFailureReason = ''
    this.setStatus(statusMap.success)
    // Capture the remote desktop size from the RFB connection
    this.setState({
      loading: false,
      failure: ''
    })
    this._attachClipboardSync()
  }

  onDesktopsize = (event) => {
  }

  onDisconnect = (event) => {
    this._detachClipboardSync()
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

  onSecurityfailure = (event) => {
    message.error('Security Failure: ' + event.detail?.reason)
  }

  onSerververification = (event) => {
    // RA2ne (RealVNC) authentication requires the client to approve
    // the server's public key before the handshake can proceed.
    // Auto-approve since the user explicitly initiated the connection.
    console.debug('[VNC-CLIENT] Server verification event, approving server:', event.detail?.type)
    this.rfb?.approveServer()
  }

  onOk = (res) => {
    this.setState({
      showConfirm: false
    })
    this.rfb?.sendCredentials(res)
  }

  onCredentialsrequired = (event) => {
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

  onClipboard = (event) => {
    const text = event?.detail?.text
    if (!text || text === this.lastClip) {
      return
    }
    // Track so our click-driven sync won't echo this same text back to the
    // server (some servers re-broadcast what they receive).
    this.lastClip = text
    copy(text)
  }

  // Push the current local clipboard to the remote when it has changed.
  // This implements the local -> remote direction that noVNC cannot do itself.
  // Triggered on view click instead of polling, so it only runs right when the
  // user is about to interact with the remote desktop (e.g. before pasting).
  handleViewMouseDown = () => {
    const rfb = this.rfb
    if (!rfb || this.vncViewOnly) {
      return
    }
    let text
    try {
      text = readClipboard()
    } catch (e) {
      return
    }
    if (!text || text === this.lastClip) {
      return
    }
    this.lastClip = text
    try {
      rfb.clipboardPasteFrom(text)
    } catch (e) {
      // clipboardPasteFrom can throw if the socket is in a bad state; ignore
    }
  }

  // noVNC calls stopPropagation() on canvas mouse events in the bubble phase,
  // so React's delegated onClick (or any bubble-phase listener) never fires.
  // We attach a CAPTURE-phase mousedown listener on the wrapper so it runs
  // before noVNC can stop propagation. mousedown also fires earlier than click,
  // giving the remote clipboard time to update before the user pastes.
  _attachClipboardSync = () => {
    this._detachClipboardSync()
    const el = this.domRef.current
    if (!el) {
      return
    }
    el.addEventListener('mousedown', this.handleViewMouseDown, true)
  }

  _detachClipboardSync = () => {
    const el = this.domRef.current
    if (el) {
      el.removeEventListener('mousedown', this.handleViewMouseDown, true)
    }
  }

  onBell = (event) => {
    message.warning('Bell')
  }

  onDesktopname = (event) => {
    this.setState({
      name: event?.detail?.name || ''
    })
    this.checkScreens()
  }

  onCapabilities = (capabilities) => {
    setTimeout(this.checkScreens, 1000)
  }

  processScreens = (screens) => {
    if (!screens || !screens.length) {
      return []
    }
    return screens.map((s, i) => ({
      name: `Screen ${i + 1}`,
      ...s,
      id: s.id !== undefined ? s.id : i
    }))
  }

  onScreens = (event) => {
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

  componentDidUpdate (prevProps, prevState) {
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
        if (screen) {
          const scale = this.rfb._display.scale
          container.scrollTo(screen.x * scale, screen.y * scale)
        }
      }
    }, 50)
  }

  handleSelectScreen = (id) => {
    this.setState({
      currentScreen: id
    })
    // updateViewLayout will be called by componentDidUpdate
  }

  getDom = () => {
    return this.domRef.current
  }

  handleReInit = () => {
    this._detachClipboardSync()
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
