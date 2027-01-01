import { PureComponent, createRef, type ClipboardEvent, type DragEvent } from 'react'
import type { ClipboardData, Session } from 'ironrdp-wasm'
import type { IronRdp } from '../../types/rdp'
import type { RemoteControlOptions, RemoteSessionProps } from '../../types/remote-session'
import type { FileSession } from '../../types/socket'
import type { Endpoint } from '../../models/profile'
import type { ConnectionStatus } from '../../common/constants/connection'
import { createTerm } from '../terminal/terminal-apis'
import { graphicsSessionOptions } from '../../models/session.ts'
import { graphicsTarget } from '../terminal/terminal-transport.js'
import { pick } from 'lodash-es'
import { handleErr } from '../../common/fetch'
import { errorText } from '../../common/error-text'
import {
  statusMap
} from '../../common/constants'
import {
  ReloadOutlined,
  EditOutlined,
  SwapOutlined
} from '@ant-design/icons'
import {
  Button,
  Select
} from 'antd'
import * as ls from '../../common/safe-local-storage'
import { isMac } from '../../common/platform'
import { getScancode } from './code-scan'
import { getRDCleanPathDetails, isIronError, rdCleanPathText, negotiationText } from './rdp-errors'
import { logonSettings } from './rdp-logon'
import { fixedResolutions, type Resolution } from './resolutions'
import { readClipboardAsync } from '../../common/clipboard'
import RemoteFloatControl from '../common/remote-float-control'
import RemoteSessionShell from '../common/remote-session-shell'
import { eventToRemotePos } from '../common/remote-pointer'
import SwitchLabel from '../common/switch'
import HelpIcon from '../common/help-icon'
import Modal from '../common/modal'
import RdpCredForm from './rdp-cred-form'
import { credentialsFromProvider, connectedToProvider } from '../../common/credential-provider.tsx'
import { credentialOptions, type Credentials } from '../../common/credential-provider-utils.ts'
import { FileTransferManager, createFileLogger, type TransferState } from './file-transfer'
import { notification } from '../common/notification'
import message from '../common/message'
import FileTransferPanel from './file-transfer-panel'
import './rdp.styl'

const { Option } = Select

interface RdpState extends Resolution {
  loading: boolean
  scaleViewport: boolean
  swapCtrlCmd: boolean
  transferOpen: boolean
  transfer: TransferState | null
  showCredPrompt: boolean
}

// Whether the server paints the mouse cursor into the bitmap stream.
// false: the cursor is drawn locally (a CSS cursor on the canvas), so it moves
// at local input rate instead of waiting for pointer updates to come back
// through the graphics pipeline - which is the first thing that looks frozen
// on a busy remote desktop. The cost is that the cursor no longer changes
// shape per context (I-beam over text, resize handles, ...).
const ENABLE_SERVER_POINTER = false

// remembered per host, like the resolution and scale-viewport switches
const swapCtrlCmdLsKey = (host?: string) => `rdp-swap-ctrl-cmd-${host}`

function isResolution (value: unknown): value is Resolution {
  return !!value && typeof value === 'object' &&
    'id' in value && typeof value.id === 'string' &&
    'width' in value && typeof value.width === 'number' &&
    'height' in value && typeof value.height === 'number'
}

async function loadWasmModule () {
  if (window.ironRdp) return window.ironRdp
  console.debug('[RDP-CLIENT] Loading IronRDP WASM module...')
  const mod = await import('ironrdp-wasm')
  window.ironRdp = {
    wasmInit: mod.default,
    wasmSetup: mod.setup,
    SessionBuilder: mod.SessionBuilder,
    DesktopSize: mod.DesktopSize,
    InputTransaction: mod.InputTransaction,
    DeviceEvent: mod.DeviceEvent,
    Extension: mod.Extension,
    ClipboardData: mod.ClipboardData
  }
  await window.ironRdp.wasmInit()
  window.ironRdp.wasmSetup('info')
  console.debug('[RDP-CLIENT] IronRDP WASM module loaded and initialized')
  return window.ironRdp
}

export default class RdpSession extends PureComponent<RemoteSessionProps, RdpState> {
  canvasRef = createRef<globalThis.HTMLCanvasElement>()
  declare channelLifetime?: AbortController
  declare tab?: Endpoint
  declare credentials?: Awaited<ReturnType<typeof credentialsFromProvider>>
  declare pid?: FileSession['pid']
  declare nla?: boolean
  // Input handlers only use the module after the session has connected.
  declare ironRdp: IronRdp
  declare session: Session | null
  declare fileTransfer: FileTransferManager | null
  declare log: ReturnType<typeof createFileLogger>
  declare _menuShortcutsIgnored: boolean
  declare _inputHandlersSetup?: boolean

  constructor (props: RemoteSessionProps) {
    const id = `rdp-reso-${props.tab.host}`
    const resObj = ls.getItemJSON(id)
    const scaleViewportId = `rdp-scale-view-${props.tab.host}`
    const scaleViewport = !!ls.getItemJSON(scaleViewportId, false)
    const swapCtrlCmd = !!ls.getItemJSON(swapCtrlCmdLsKey(props.tab.host), false)
    super(props)
    this.state = {
      loading: false,
      scaleViewport,
      swapCtrlCmd,
      ...(isResolution(resObj) ? resObj : fixedResolutions[0]),
      transferOpen: false,
      transfer: null,
      showCredPrompt: false
    }
    this.session = null
    this.fileTransfer = null
    this.log = createFileLogger()
    // what the main process currently believes; see syncMenuShortcuts
    this._menuShortcutsIgnored = false
  }

  componentDidMount () {
    this.remoteInit()
  }

  componentWillUnmount () {
    this.cleanup()
  }

  cleanup = () => {
    this.channelLifetime?.abort()
    // a closed/reloaded tab must not leave the app menu ignoring its shortcuts
    this.setMenuShortcutsIgnored(false)
    if (this.session) {
      try {
        this.session.shutdown()
      } catch (e) {
        this.log(`session.shutdown() error: ${errorText(e)}`, 'error')
      }
      this.session = null
    }
    if (this.fileTransfer) {
      this.fileTransfer.cleanup()
      this.fileTransfer = null
    }
  }

  runInitScript = () => { }

  // fullscreen always fills the screen, the per tab setting only applies
  // windowed; the switch is not reachable in fullscreen anyway
  getFit = () => {
    return !!this.props.fullscreen || !!this.state.scaleViewport
  }

  setStatus = (status: ConnectionStatus) => {
    const id = this.props.tab?.id
    this.props.editTab(id, {
      status
    })
  }

  buildWsUrl = (port: number | undefined, type = 'rdp', extra = '') => {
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

  remoteInit = async (credOverride?: Credentials) => {
    const lifetime = this.channelLifetime = new AbortController()
    this.setStatus(statusMap.processing)
    this.setState({
      loading: true
    })
    const { config } = this.props
    const { id } = this.props
    const tab = {
      ...window.store.applyProfileToTabs(this.props.tab || {}),
      ...credOverride
    }
    // a bookmark that asks a password manager for its password, when it has
    // none saved (without NLA only the user name is used, see rdp-logon.ts)
    if (!credOverride) {
      this.credentials = await credentialsFromProvider(tab)
      Object.assign(tab, credentialOptions(this.credentials, 'rdp'))
    }
    // keep resolved credentials for the connect-time prompt
    this.tab = tab
    // a new entry: ask for user name and password first
    if (!tab.username || (!credOverride && this.credentials?.newEntry)) {
      this.setState({
        loading: false,
        showCredPrompt: true
      })
      return
    }
    const opts = graphicsSessionOptions(tab, config, id)

    if (lifetime.signal.aborted) return
    const r: FileSession | undefined = await createTerm(opts, lifetime.signal)
      .catch((err: unknown) => {
        handleErr({ message: errorText(err) })
        return undefined
      })
    if (lifetime.signal.aborted) return
    if (!r) {
      this.setState({ loading: false })
      this.setStatus(statusMap.error)
      return
    }

    const {
      pid, port
    } = r
    this.pid = pid

    const { width, height } = this.state

    try {
      this.ironRdp = await loadWasmModule()
    } catch (e) {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      this.log(`Failed to load WASM module: ${errorText(e)}`, 'error')
      this.setState({ loading: false })
      this.setStatus(statusMap.error)
      return
    }

    if (lifetime.signal.aborted) return
    const proxyAddress: string = graphicsTarget(r, 'rdp', { width, height },
      () => this.buildWsUrl(port, 'rdp', `&width=${width}&height=${height}`))
    const mode = logonSettings(tab)

    try {
      const canvas = this.canvasRef.current
      if (!canvas) {
        this.log('Canvas ref not available', 'error')
        this.setState({ loading: false })
        this.setStatus(statusMap.error)
        return
      }

      const rdpHost = tab.host
      const rdpPort = tab.port || 3389
      const destination = `${rdpHost}:${rdpPort}`
      const username = tab.username || ''
      const { password } = mode

      const desktopSize = new this.ironRdp.DesktopSize(width, height)
      // NLA only when the bookmark asks for it; without it the server is not
      // authenticated, so logonSettings drops the password (rdp-logon.ts)
      this.nla = mode.nla
      const enableCredsspExt = new this.ironRdp.Extension('enable_credssp', mode.nla)
      // Unknown extensions are ignored by older wasm builds, so this is safe to
      // pass unconditionally.
      const pointerExt = new this.ironRdp.Extension('enable_server_pointer', ENABLE_SERVER_POINTER)

      const builder = new this.ironRdp.SessionBuilder()
      builder.username(username)
      builder.password(password)
      if (tab.domain) {
        builder.serverDomain(tab.domain)
      }
      builder.destination(destination)
      builder.proxyAddress(proxyAddress)
      builder.authToken('none')
      builder.desktopSize(desktopSize)
      builder.renderCanvas(canvas)
      builder.extension(enableCredsspExt)
      builder.extension(pointerExt)

      this.fileTransfer = new FileTransferManager(
        () => this.session,
        this.log,
        transfer => this.setState({ transfer }),
        readClipboardAsync
      )

      const fileTransferExtensions = this.fileTransfer.createExtensions()
      fileTransferExtensions.forEach((ext) => {
        builder.extension(ext)
      })

      builder.remoteClipboardChangedCallback((clipboardData: ClipboardData) => {
        try {
          if (!lifetime.signal.aborted) this.fileTransfer?.remoteClipboardChanged(clipboardData)
        } catch (e) {
          this.log(`Clipboard error: ${errorText(e)}`, 'error')
        }
      })

      builder.forceClipboardUpdateCallback(() => {
        if (!lifetime.signal.aborted) this.syncLocalToRemote(true)
      })

      builder.setCursorStyleCallbackContext(canvas)
      builder.setCursorStyleCallback(function (style: string) {
        canvas.style.cursor = style || 'default'
      })

      const session = await builder.connect()
      if (lifetime.signal.aborted) {
        session.shutdown()
        return
      }
      this.session = session
      this.setStatus(statusMap.success)
      // logged on with a password typed in the form: save or offer it; only
      // NLA proves it, without NLA it is not even sent
      if (credOverride?.password && mode.nla) {
        connectedToProvider(tab, this.credentials, {
          username: tab.username,
          password: credOverride.password
        })
      }

      const ds = this.session.desktopSize()

      canvas.width = ds.width
      canvas.height = ds.height

      this.setState({
        loading: false
      })

      canvas.focus()

      this.session.run().then((info) => {
        if (lifetime.signal.aborted) return
        this.log(`Session ended: ${info.reason()}`, 'info')
        this.onSessionEnd()
      }).catch((e: unknown) => {
        if (lifetime.signal.aborted) return
        this.showError(e)
        this.onSessionEnd()
      })
    } catch (e) {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      this.showError(e)
      this.setState({
        loading: false,
        // let the user retry with different credentials on auth failure
        showCredPrompt: this.isAuthError(e) ? true : this.state.showCredPrompt
      })
      this.setStatus(statusMap.error)
    }
  }

  formatError = (e: unknown) => {
    if (isIronError(e) && '__wbg_ptr' in e) {
      try {
        const kindNames = {
          0: 'General',
          1: 'WrongPassword',
          2: 'LogonFailure',
          3: 'AccessDenied',
          4: 'RDCleanPath',
          5: 'ProxyConnect',
          6: 'NegotiationFailure'
        }
        const kind = e.kind()
        const bt = e.backtrace?.() || ''
        return `[${kindNames[kind] || kind}] ${bt}`
      } catch (_) { }
    }
    return errorText(e)
  }

  // WrongPassword(1) / LogonFailure(2)
  isAuthError = (err: unknown) => {
    if (isIronError(err) && '__wbg_ptr' in err) {
      try {
        const kind = err.kind()
        return kind === 1 || kind === 2
      } catch (_) { }
    }
    return false
  }

  // map known IronErrorKind codes to a user-friendly message
  errText = (err: unknown) => {
    if (this.isAuthError(err)) {
      return window.translate('loginFail') + ` (${this.formatError(err)})`
    }
    const { host, port = 3389 } = this.props.tab || {}
    return rdCleanPathText(getRDCleanPathDetails(err), host, port) ||
      negotiationText(err, this.nla !== false) ||
      this.formatError(err)
  }

  // stays until closed: a connect can fail after a 20s timeout, when
  // nobody looks at a toast any more
  showError = (err: unknown) => {
    const text = this.errText(err)
    this.log(`Connection failed: ${this.formatError(err)}`, 'error')
    notification.error({
      message: `RDP: ${this.props.tab?.title || this.props.tab?.host || ''}`,
      description: text,
      duration: 0
    })
  }

  onCredSubmit = (res: Credentials) => {
    this.setState({
      showCredPrompt: false
    })
    // tear down the failed attempt before reconnecting
    this.cleanup()
    // reconnect with the provided credentials, not persisted to the bookmark
    this.remoteInit(res)
  }

  onCredCancel = () => {
    this.setState({
      showCredPrompt: false
    })
    this.setStatus(statusMap.error)
  }

  renderCredPrompt = () => {
    const {
      showCredPrompt
    } = this.state
    if (!showCredPrompt) {
      return null
    }
    const confirmProps = {
      title: window.translate('credentialsRequired'),
      footer: null,
      open: true,
      onCancel: this.onCredCancel
    }
    return (
      <Modal
        {...confirmProps}
      >
        <RdpCredForm
          initialValues={pick(this.tab, ['username', 'password'])}
          handleFinish={this.onCredSubmit}
        />
      </Modal>
    )
  }

  syncLocalToRemote = (initial = false) => {
    return this.fileTransfer?.syncClipboard(initial).catch((e: unknown) => {
      this.log(`Local clipboard sync error: ${errorText(e)}`, 'error')
    })
  }

  onSessionEnd = () => {
    this.session = null
    this.cleanup()
    this.setState({ transfer: null, transferOpen: false })
    this.setStatus(statusMap.error)
  }

  setupInputHandlers = () => {
    const canvas = this.canvasRef.current
    if (!canvas || this._inputHandlersSetup) return
    this._inputHandlersSetup = true

    canvas.addEventListener('keydown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (!this.session) return
      const scancode = this.getScancode(e.code)
      if (scancode === null) return
      try {
        const event = this.ironRdp.DeviceEvent.keyPressed(scancode)
        const tx = new this.ironRdp.InputTransaction()
        tx.addEvent(event)
        this.session.applyInputs(tx)
      } catch (err) {
        this.log(`Key press error: ${errorText(err)}`, 'error')
      }
    })

    canvas.addEventListener('keyup', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (!this.session) return
      const scancode = this.getScancode(e.code)
      if (scancode === null) return
      try {
        const event = this.ironRdp.DeviceEvent.keyReleased(scancode)
        const tx = new this.ironRdp.InputTransaction()
        tx.addEvent(event)
        this.session.applyInputs(tx)
      } catch (err) {
        this.log(`Key release error: ${errorText(err)}`, 'error')
      }
    })

    // Coalesce mouse moves to at most one per animation frame. A high polling
    // rate mouse otherwise produces far more input transactions than the
    // session loop can drain, and every one of them competes with the frames
    // coming back from the server.
    let pendingMousePos: ReturnType<typeof eventToRemotePos> | null = null
    let mouseRafId: number | null = null

    const flushMouseMove = () => {
      mouseRafId = null
      const pos = pendingMousePos
      pendingMousePos = null
      if (!pos || !this.session) return
      try {
        const event = this.ironRdp.DeviceEvent.mouseMove(pos.x, pos.y)
        const tx = new this.ironRdp.InputTransaction()
        tx.addEvent(event)
        this.session.applyInputs(tx)
      } catch (err) {
        // suppress frequent mouse errors
      }
    }

    // A click must land where the user actually is, not at the last frame's
    // position.
    const flushMouseMoveNow = () => {
      if (mouseRafId !== null) {
        window.cancelAnimationFrame(mouseRafId)
        flushMouseMove()
      }
    }

    canvas.addEventListener('mousemove', (e) => {
      if (!this.session) return
      // the canvas is rendered with object-fit: contain, so the pointer has
      // to be mapped through the real surface rect (see remote-pointer.ts)
      pendingMousePos = eventToRemotePos(
        e,
        canvas,
        canvas.width,
        canvas.height
      )
      if (mouseRafId === null) {
        mouseRafId = window.requestAnimationFrame(flushMouseMove)
      }
    })

    canvas.addEventListener('mousedown', (e) => {
      e.preventDefault()
      canvas.focus()
      flushMouseMoveNow()
      if (!this.session) return
      try {
        const event = this.ironRdp.DeviceEvent.mouseButtonPressed(e.button)
        const tx = new this.ironRdp.InputTransaction()
        tx.addEvent(event)
        this.session.applyInputs(tx)
      } catch (err) {
        this.log(`Mouse down error: ${errorText(err)}`, 'error')
      }
    })

    canvas.addEventListener('mouseup', (e) => {
      e.preventDefault()
      flushMouseMoveNow()
      if (!this.session) return
      try {
        const event = this.ironRdp.DeviceEvent.mouseButtonReleased(e.button)
        const tx = new this.ironRdp.InputTransaction()
        tx.addEvent(event)
        this.session.applyInputs(tx)
      } catch (err) {
        this.log(`Mouse up error: ${errorText(err)}`, 'error')
      }
    })

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault()
      if (!this.session) return
      try {
        if (e.deltaY !== 0) {
          const amount = e.deltaY > 0 ? -1 : 1
          const event = this.ironRdp.DeviceEvent.wheelRotations(true, amount, 1)
          const tx = new this.ironRdp.InputTransaction()
          tx.addEvent(event)
          this.session.applyInputs(tx)
        }
        if (e.deltaX !== 0) {
          const amount = e.deltaX > 0 ? -1 : 1
          const event = this.ironRdp.DeviceEvent.wheelRotations(false, amount, 1)
          const tx = new this.ironRdp.InputTransaction()
          tx.addEvent(event)
          this.session.applyInputs(tx)
        }
      } catch (err) {
        this.log(`Wheel error: ${errorText(err)}`, 'error')
      }
    }, { passive: false })

    canvas.addEventListener('contextmenu', (e) => e.preventDefault())

    canvas.addEventListener('focus', () => {
      this.syncMenuShortcuts()
      this.syncLocalToRemote()
    })

    canvas.addEventListener('blur', () => {
      this.syncMenuShortcuts()
    })
  }

  getScancode = (code: string) => {
    const sc = getScancode(code, this.state.swapCtrlCmd)
    return sc !== undefined ? sc : null
  }

  // A registered menu accelerator is consumed by AppKit before the page ever
  // sees the keydown, so with the swap on Cmd+C/V/A/Z/X would still run the
  // local Edit menu instead of reaching the remote as Ctrl+C/V/A/Z/X. While -
  // and only while - the swapped canvas holds focus, tell the main process to
  // stop honouring the app menu's shortcuts.
  setMenuShortcutsIgnored = (active: boolean) => {
    if (active === this._menuShortcutsIgnored) return
    this._menuShortcutsIgnored = active
    try {
      // the web client has no app menu, and older bridges do not know the call
      window.pre.runGlobalAsync('setRdpSwapCtrlCmd', active).catch(() => {})
    } catch (e) { }
  }

  syncMenuShortcuts = () => {
    const canvas = this.canvasRef.current
    this.setMenuShortcutsIgnored(
      isMac &&
      !!this.state.swapCtrlCmd &&
      !!canvas &&
      document.activeElement === canvas
    )
  }

  handleSwapCtrlCmdChange = (v: boolean) => {
    ls.setItemJSON(swapCtrlCmdLsKey(this.props.tab.host), v)
    this.setState({ swapCtrlCmd: v }, () => {
      // clicking the switch took focus away from the canvas; give it back so
      // the swap is usable immediately
      this.canvasRef.current?.focus()
      this.syncMenuShortcuts()
    })
  }

  handleEditResolutions = () => {
    window.store.toggleResolutionEdit()
  }

  handleReInit = () => {
    this.cleanup()
    this.props.reloadTab(
      this.props.tab
    )
  }

  handleReload = () => {
    this.props.reloadTab(
      this.props.tab
    )
  }

  getAllRes = () => {
    return [
      ...this.props.resolutions,
      ...fixedResolutions
    ]
  }

  handleResChange = (v: string) => {
    const res = this.getAllRes().find(d => d.id === v)
    if (!res) return
    const id = `rdp-reso-${this.props.tab.host}`
    ls.setItemJSON(id, res)
    this.setState(res, this.handleReInit)
  }

  handleScaleViewChange = (v: boolean) => {
    const scaleViewportId = `rdp-scale-view-${this.props.tab.host}`
    ls.setItemJSON(scaleViewportId, v)
    this.setState({
      scaleViewport: v
    })
  }

  renderHelp = () => {
    return null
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
      onFileTransfer: fixedPosition && this.session ? this.handleToggleTransfer : undefined,
      fixedPosition,
      showExitFullscreen,
      className
    }
  }

  sendShortcut = (codes: readonly number[]) => {
    if (!this.session) return
    try {
      const { DeviceEvent, InputTransaction } = this.ironRdp
      const tx = new InputTransaction()
      for (const code of codes) tx.addEvent(DeviceEvent.keyPressed(code))
      for (const code of [...codes].reverse()) tx.addEvent(DeviceEvent.keyReleased(code))
      this.session.applyInputs(tx)
    } catch (err) {
      this.log(`Failed to send shortcut: ${errorText(err)}`, 'error')
    }
  }

  handleSendCtrlAltDel = () => this.sendShortcut([0x1D, 0x38, 0x53])

  handlePasteOnRemote = () => {
    this.canvasRef.current?.focus()
    this.sendShortcut([0x1D, 0x2F]) // Ctrl+V in the active remote window
  }

  handleToggleTransfer = () => {
    this.setState(({ transferOpen }) => ({ transferOpen: !transferOpen }), () => {
      if (!this.state.transferOpen) this.canvasRef.current?.focus()
    })
  }

  handleStageFiles = (files: globalThis.FileList) => {
    try {
      if (this.fileTransfer?.uploadFiles(Array.from(files))) {
        this.setState({ transferOpen: true }, () => this.canvasRef.current?.focus())
      }
    } catch (err) {
      message.error(this.formatError(err))
    }
  }

  handleFileDrop = (event: DragEvent | ClipboardEvent) => {
    event.preventDefault()
    const data = 'dataTransfer' in event ? event.dataTransfer : event.clipboardData
    if (!data.files.length) {
      message.info('Copy files in your file manager, then paste them here.')
      return
    }
    if (this.state.transfer?.downloading) {
      message.info('Wait for the download to finish or cancel it first.')
      return
    }
    if (Array.from(data.items).some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
      message.warning('Choose individual files to transfer over RDP.')
      return
    }
    this.handleStageFiles(data.files)
  }

  handlePasteEvent = async (event: ClipboardEvent) => {
    event.preventDefault()
    const transfer = this.fileTransfer
    if (transfer?.uploads.some(file => file.status === 'offering')) return
    if (transfer?.pending) {
      // An Edit > Paste accelerator can consume the key before the canvas.
      if (!transfer.uploading) await this.syncLocalToRemote()
      if (transfer !== this.fileTransfer) return
      this.handlePasteOnRemote()
    } else if (event.clipboardData.files.length) {
      this.handleFileDrop(event)
    } else {
      this.syncLocalToRemote()
    }
  }

  handleDownload = async (index?: number) => {
    try {
      await this.fileTransfer?.downloadFiles(index)
    } catch (err) {
      message.error(this.formatError(err))
    }
  }

  renderTransferPanel = () => {
    if (!this.state.transferOpen || !this.session) return null
    return (
      <FileTransferPanel
        transfer={this.state.transfer}
        onFiles={this.handleStageFiles}
        onDrop={this.handleFileDrop}
        onPasteRemote={this.handlePasteOnRemote}
        onDownload={this.handleDownload}
        onCancel={() => this.fileTransfer?.cancelDownload()}
        onClear={() => this.fileTransfer?.clear()}
        onClose={this.handleToggleTransfer}
      />
    )
  }

  componentDidUpdate () {
    this.setupInputHandlers()
  }

  renderControlLeft = () => {
    const { id, transfer, transferOpen } = this.state
    const count = transfer?.downloads.filter(f => f.status !== 'done').length ||
      transfer?.uploads.filter(f => f.status !== 'done').length || 0
    const sleProps = {
      value: id,
      onChange: this.handleResChange,
      popupMatchSelectWidth: false
    }
    const scaleProps = {
      checked: this.state.scaleViewport,
      onChange: this.handleScaleViewChange,
      label: window.translate('scaleViewport'),
      className: 'mg1l'
    }
    // macOS only: swapping Ctrl/Command is meaningless on a Mac host, and the
    // remote has to be Windows for the Win key to be the other half of the swap.
    // The label is a literal glyph pair, not a translated string: "ctrl <-> cmd"
    // reads the same in every language and needs no locale slot.
    const swapProps = {
      checked: !!this.state.swapCtrlCmd,
      onChange: this.handleSwapCtrlCmdChange,
      label: 'ctrl ⇄ cmd',
      className: 'mg1l'
    }
    return (
      <>
        <ReloadOutlined
          onClick={this.handleReInit}
          className='mg2r mg1l pointer'
        />
        <Select
          {...sleProps}
        >
          {
            this.getAllRes().map(d => {
              const v = d.id
              return (
                <Option
                  key={v}
                  value={v}
                >
                  {d.width}x{d.height}
                </Option>
              )
            })
          }
        </Select>
        <EditOutlined
          onClick={this.handleEditResolutions}
          className='mg2r mg1l pointer'
        />
        {this.renderInfo()}
        <SwitchLabel
          {...scaleProps}
        />
        {
          isMac
            ? <SwitchLabel {...swapProps} />
            : null
        }
        <Button
          className='mg2l'
          size='small'
          type={transferOpen || count ? 'primary' : 'default'}
          icon={<SwapOutlined />}
          onClick={this.handleToggleTransfer}
          disabled={!this.session}
          aria-expanded={transferOpen}
        >
          {window.translate('fileTransfers')}{count ? ` (${count})` : ''}
        </Button>
        <HelpIcon
          link='https://github.com/electerm/electerm/wiki/RDP-File-Transfer'
          className='mg2r mg1l'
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
    const { width, height, loading } = this.state
    const controlProps = this.getControlProps()
    return (
      <RemoteSessionShell
        loading={loading}
        fit={this.getFit()}
        wrapClassName='rdp-session-wrap'
        controlLeft={this.renderControlLeft()}
        controlRight={this.renderControlRight()}
        floatControl={<RemoteFloatControl {...controlProps} />}
        overlay={this.renderCredPrompt() || this.renderTransferPanel()}
      >
        <canvas
          className='rdp-canvas'
          width={width}
          height={height}
          tabIndex={0}
          onPaste={this.handlePasteEvent}
          onDragOver={event => event.preventDefault()}
          onDrop={this.handleFileDrop}
          ref={this.canvasRef}
        />
      </RemoteSessionShell>
    )
  }
}
