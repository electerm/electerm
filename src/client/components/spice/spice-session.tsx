import { PureComponent, createRef } from 'react'
import type { RemoteControlOptions, RemoteSessionProps } from '../../types/remote-session'
import type { FileSession } from '../../types/socket'
import { createTerm } from '../terminal/terminal-apis'
import { graphicsSessionOptions } from '../../models/session.ts'
import { graphicsTarget } from '../terminal/terminal-transport.js'
import deepCopy from 'json-deep-copy'
import { handleErr } from '../../common/fetch'
import {
  statusMap
} from '../../common/constants'
import {
  ReloadOutlined
} from '@ant-design/icons'
import * as ls from '../../common/safe-local-storage'
import { credentialsFromProvider } from '../../common/credential-provider.tsx'
import { credentialOptions } from '../../common/credential-provider-utils.ts'
import RemoteFloatControl from '../common/remote-float-control'
import RemoteSessionShell from '../common/remote-session-shell'
import { eventToRemotePos } from '../common/remote-pointer'
import SwitchLabel from '../common/switch'
import type { SpiceMainConn } from 'spice-client'
import './spice.styl'

declare global {
  export interface Window {
    spiceHtml5?: Pick<typeof import('spice-client'), 'SpiceMainConn' | 'sendCtrlAltDel'>
  }
}

async function loadSpiceModule () {
  if (window.spiceHtml5) return window.spiceHtml5
  const mod = await import('spice-client')
  window.spiceHtml5 = {
    SpiceMainConn: mod.SpiceMainConn,
    sendCtrlAltDel: mod.sendCtrlAltDel
  }
  return window.spiceHtml5
}

interface State {
  loading: boolean
  connected: boolean
  scaleViewport: boolean
}

export default class SpiceSession extends PureComponent<RemoteSessionProps, State> {
  declare viewSize?: { width: number, height: number }
  declare pid?: string
  declare channelLifetime?: AbortController
  declare spiceConn: SpiceMainConn | null
  declare screenId: string

  constructor (props: RemoteSessionProps) {
    const scaleViewportId = `spice-scale-view-${props.tab.host}`
    const scaleViewport = !!ls.getItemJSON(scaleViewportId, false)
    super(props)
    this.state = {
      loading: false,
      connected: false,
      scaleViewport
    }
    this.spiceConn = null
    this.screenId = `spice-screen-${props.tab.id}`
  }

  domRef = createRef<globalThis.HTMLDivElement>()

  componentDidMount () {
    this.remoteInit()
    this.attachMouseScaleFix()
  }

  componentWillUnmount () {
    this.detachMouseScaleFix()
    this.cleanup()
  }

  // The spice client sends event.offsetX/offsetY to the remote as-is, but when
  // the canvas is CSS-scaled (fit mode), those are display pixels instead of
  // remote surface pixels. On high resolution remote screens the pointer then
  // only reaches the top-left region. Convert display coords to surface coords
  // before the lib's handlers run (same mapping as rdp, see remote-pointer.js).
  handleMouseScaleFix = (e: globalThis.MouseEvent) => {
    const canvas = this.domRef.current?.querySelector('canvas')
    if (!canvas || !canvas.width || !canvas.height) return
    const { x, y } = eventToRemotePos(e, canvas, canvas.width, canvas.height)
    Object.defineProperty(e, 'offsetX', {
      value: x
    })
    Object.defineProperty(e, 'offsetY', {
      value: y
    })
  }

  attachMouseScaleFix = () => {
    this.domRef.current?.addEventListener(
      'mousemove',
      this.handleMouseScaleFix,
      true
    )
  }

  detachMouseScaleFix = () => {
    this.domRef.current?.removeEventListener(
      'mousemove',
      this.handleMouseScaleFix,
      true
    )
  }

  cleanup = () => {
    this.channelLifetime?.abort()
    if (this.spiceConn) {
      try {
        this.spiceConn.stop()
      } catch (e) {}
      this.spiceConn = null
    }
  }

  setStatus = (status: string) => {
    const id = this.props.tab?.id
    this.props.editTab(id, {
      status
    })
  }

  buildWsUrl = (port: number | undefined, type = 'spice', extra = '') => {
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

  // fullscreen always fills the screen, the per tab setting only applies
  // windowed; the switch is not reachable in fullscreen anyway
  getFit = () => {
    if (this.props.fullscreen) {
      return true
    }
    return !!this.state.scaleViewport
  }

  handleViewportResize = (width: number, height: number) => {
    this.viewSize = { width, height }
  }

  handleSendCtrlAltDel = () => {
    if (this.spiceConn && window.spiceHtml5?.sendCtrlAltDel) {
      window.spiceHtml5.sendCtrlAltDel(this.spiceConn)
    }
  }

  handleScaleViewChange = (v: boolean) => {
    const scaleViewportId = `spice-scale-view-${this.props.tab.host}`
    ls.setItemJSON(scaleViewportId, v)
    this.setState({
      scaleViewport: v
    })
  }

  getControlProps = (options: RemoteControlOptions = {}) => {
    const {
      fixedPosition = true,
      showExitFullscreen = true,
      className = ''
    } = options

    return {
      isFullScreen: this.props.fullscreen,
      onSendCtrlAltDel: this.handleSendCtrlAltDel,
      screens: [],
      currentScreen: null,
      onSelectScreen: () => {},
      fixedPosition,
      showExitFullscreen,
      className
    }
  }

  renderControlLeft = () => {
    const scaleProps = {
      checked: this.state.scaleViewport,
      onChange: this.handleScaleViewChange,
      label: window.translate('scaleViewport'),
      className: 'mg1l'
    }
    return (
      <>
        <ReloadOutlined
          onClick={this.handleReInit}
          className='mg2r mg1l pointer'
        />
        {this.renderInfo()}
        <SwitchLabel
          {...scaleProps}
        />
      </>
    )
  }

  renderControlRight = () => {
    const contrlProps = this.getControlProps({
      fixedPosition: false,
      showExitFullscreen: false,
      className: 'mg1l'
    })
    return (
      <>
        {this.props.fullscreenIcon()}
        <RemoteFloatControl {...contrlProps} />
      </>
    )
  }

  remoteInit = async () => {
    const lifetime = this.channelLifetime = new AbortController()
    this.setState({
      loading: true
    })
    const { config } = this.props
    const { id } = this.props
    const tab = window.store.applyProfile(deepCopy(this.props.tab || {}))
    // a bookmark that asks a password manager for its password, when it has
    // none saved
    Object.assign(tab, credentialOptions(await credentialsFromProvider(tab), 'spice'))
    const {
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
    if (!r) {
      this.setState({ loading: false })
      this.setStatus(statusMap.error)
      return
    }

    const { pid, port } = r
    this.pid = pid

    let module
    try {
      module = await loadSpiceModule()
    } catch (e) {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      console.error('[SPICE] Failed to load SPICE module:', e)
      this.setState({ loading: false })
      this.setStatus(statusMap.error)
      return
    }

    const { width, height } = this.calcCanvasSize()
    if (lifetime.signal.aborted) return
    const wsUrl = graphicsTarget(r, 'spice', { width, height },
      () => this.buildWsUrl(port, 'spice', `&width=${width}&height=${height}`))

    try {
      const { SpiceMainConn } = module
      const spiceOpts = {
        uri: wsUrl,
        password: password || '',
        screen_id: this.screenId,
        onsuccess: () => {
          this.setState({
            loading: false,
            connected: true
          })
          this.setStatus(statusMap.success)
        },
        onerror: (e: unknown) => {
          console.error('[SPICE] Connection error:', e)
          this.setState({ loading: false })
          this.setStatus(statusMap.error)
        },
        onagent: () => {}
      }

      this.spiceConn = new SpiceMainConn(spiceOpts)

      this.setState({
        loading: false
      })
    } catch (e) {
      lifetime.abort()
      console.error('[SPICE] Connection failed:', e)
      this.setState({ loading: false })
      this.setStatus(statusMap.error)
    }
  }

  handleReInit = () => {
    this.cleanup()
    this.props.reloadTab(
      this.props.tab
    )
  }

  renderInfo () {
    const {
      host,
      port,
      username
    } = this.props.tab
    return (
      <span className='mg2l mg2r'>
        {username}@{host}:{port}
      </span>
    )
  }

  render () {
    const { loading } = this.state
    const contrlProps = this.getControlProps()
    return (
      <RemoteSessionShell
        loading={loading}
        fit={this.getFit()}
        wrapClassName='spice-session-wrap'
        onViewportResize={this.handleViewportResize}
        controlLeft={this.renderControlLeft()}
        controlRight={this.renderControlRight()}
        floatControl={<RemoteFloatControl {...contrlProps} />}
      >
        <div
          className='spice-session-mount'
          id={this.screenId}
          ref={this.domRef}
        />
      </RemoteSessionShell>
    )
  }
}
