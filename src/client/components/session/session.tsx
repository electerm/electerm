/**
 * terminal/sftp wrapper
 */
import { createRef, lazy, Suspense, type CSSProperties, type DragEvent, type MouseEvent, type SyntheticEvent } from 'react'
import type { SplitLayout } from '../../common/constants/layout'
import type { StoreTab } from '../../store/init-state'
import type { ClientStore } from '../../types/platform'
import type { TerminalSnapshot } from '../../types/tab-move'
import type { TerminalProps } from '../terminal/mixins'
import { Component } from '@electerm/manate/react/class-components'
import { dropTab } from '../tabs/on-tab-drop.ts'
import Term from '../terminal/terminal.tsx'
import TermSearch from '../terminal/term-search'
import Sftp from '../sftp/sftp-entry'
import { minSftpHeight } from '../sftp/list-table-ui'
import {
  FullscreenOutlined
} from '@ant-design/icons'
import { Tooltip } from 'antd'
import defaultSettings from '../../common/default-setting'
import { getItemJSON, setItemJSON } from '../../common/safe-local-storage'
import { pick } from 'lodash-es'
import classnames from 'classnames'
import {
  paneMap,
  remoteDesktopTypes,
  terminalRdpType,
  terminalRemoteType,
  terminalVncType,
  terminalWebType,
  terminalTelnetType,
  terminalFtpType,
  terminalSpiceType
} from '../../common/constants'
import { pendingTabMoves, getTerminalRef } from '../common/ref'
import { isTerminalMoving } from '../../store/quick-command'
import message from '../common/message'
import DragHandle from '../common/drag-handle'
import sanitizeFilename from '../../common/sanitize-filename.ts'
import { getRightClickBehavior } from '../../common/right-click-behavior.ts'
import SessionControl from './session-control'
import NativeRdpSession from '../rdp/native-rdp-session.tsx'
import { isNativeRdpTab } from '../rdp/native-rdp.ts'
import LazyBoundary from '../common/lazy-boundary'
import './session.styl'

const desktopViewers = {
  [terminalRdpType]: lazy(() => import('../rdp/rdp-session')),
  [terminalVncType]: lazy(() => import('../vnc/vnc-session')),
  [terminalSpiceType]: lazy(() => import('../spice/spice-session')),
  [terminalRemoteType]: lazy(() => import('../electerm-remote/remote-session'))
}
const WebSession = lazy(() => import('../web/web-session'))
const e = window.translate
const splitKey = 'session.splitView'
const minFilePaneWidth = 240

type Preferences = TerminalSnapshot['preferences']
type Split = Preferences['split']
type Overrides = Preferences['terminalOverrides']

export type SessionProps = Pick<ClientStore,
  'activeTabId' | 'config' | 'resolutions' | 'fileOperation' | 'pinnedQuickCommandBar' | 'tabsHeight' |
  'appPath' | 'leftSidePanelWidth' | 'pinned' | 'openedSideBar' | 'fullscreen'> &
Pick<TerminalProps, 'reloadTab' | 'editTab' | 'delTab' | 'currentBatchTabId'> & {
  tab: StoreTab
  layout: SplitLayout
  width: number
  height: number
  computeHeight(height: number): number
}

type SessionState = Preferences & {
  cwd: string
  key: number
  sessionOptions: null
  broadcastInput: boolean
  enableSftp?: boolean
}

function isDesktopViewer (type?: string): type is keyof typeof desktopViewers {
  return !!type && remoteDesktopTypes.has(type)
}

function initialSplit (): Split {
  const saved = getItemJSON(splitKey, {})
  const split = saved && typeof saved === 'object' ? saved : {}
  const position = 'position' in split ? split.position : undefined
  const hideLocal = 'hideLocal' in split && split.hideLocal === true
  const size = 'size' in split ? split.size : undefined
  return {
    position: position === 'left' || position === 'right' || position === 'top' || position === 'bottom' ? position : 'auto',
    hideLocal,
    size: typeof size === 'number' && size >= 20 && size <= 80 ? size : 50
  }
}

export default class SessionWrapper extends Component<SessionProps, SessionState> {
  declare domRef: ReturnType<typeof createRef<globalThis.HTMLDivElement>>

  constructor (props: SessionProps) {
    super(props)
    this.domRef = createRef()
    const snapshot = pendingTabMoves.get(props.tab)?.snapshot
    this.state = {
      cwd: '',
      sftpPathFollowSsh: !!props.config.sftpPathFollowSsh,
      key: Math.random(),
      split: initialSplit(),
      sessionOptions: null,
      broadcastInput: false,
      wrapDisabled: false,
      terminalOverrides: {},
      ...(snapshot && 'preferences' in snapshot && snapshot.preferences)
    }
    // File-only sessions have no terminal attachment to trigger a later render.
    // Select the pane before passing it to the file manager for the first time.
    if (props.tab.enableSsh === false) props.tab.pane = paneMap.fileManager
    if (props.tab.sshSftpSplitView === undefined) {
      props.tab.sshSftpSplitView = !!props.config.sshSftpSplitView
    }
  }

  minWithForSplit = 640
  minHeightForSplit = 400

  getDom = () => {
    return this.domRef.current
  }

  isDisabled = () => {
    const { enableSsh, enableSftp } = this.props.tab
    return enableSsh === false || enableSftp === false
  }

  isSshDisabled = () => {
    return this.props.tab.enableSsh === false
  }

  isSftpDisabled = () => {
    return this.props.tab.enableSftp === false
  }

  handleSshSftpSplitView = () => {
    const nv = !this.props.tab.sshSftpSplitView
    this.editTab({
      sshSftpSplitView: nv
    })
    window.store.triggerResize()
  }

  canSplitView = () => {
    const {
      width,
      height
    } = this.props
    if (this.isDisabled()) {
      return false
    }
    return width > this.minWithForSplit ||
      height > this.minHeightForSplit
  }

  updateSplit = (change: Partial<Split>, save = true) => {
    this.setState(({ split }) => ({ split: { ...split, ...change } }))
    // A resize in an older tab must not overwrite a newer tab’s layout choice.
    if (save) setItemJSON(splitKey, { ...initialSplit(), ...change })
  }

  isSplitReversed = () => ['right', 'bottom'].includes(this.state.split.position)

  getSplitDirection = () => {
    const {
      sshSftpSplitView
    } = this.props.tab
    if (!sshSftpSplitView || !this.canSplitView()) {
      return 'tabed'
    }
    // Short cells in multi-session grids may not fit a stacked file list
    // even with the terminal at its 20% minimum. Keep the saved preference.
    if (this.props.computeHeight(this.props.height) * 0.8 < minSftpHeight) return 'leftRight'
    const { position } = this.state.split
    if (position === 'auto') {
      const { width, height } = this.props
      return width / height > this.minWithForSplit / this.minHeightForSplit ? 'leftRight' : 'topDown'
    }
    return position === 'left' || position === 'right' ? 'leftRight' : 'topDown'
  }

  handleClick = () => {
    window.store.activeTabId = this.props.tab.id
  }

  focusSessionPane = (event: SyntheticEvent) => {
    const { tab, currentBatchTabId } = this.props
    if (currentBatchTabId !== tab.id) return
    if (!(event.target instanceof globalThis.Element)) return
    const target = event.target.closest('.sftp-wrap, .terms-box, .term-search-wrap')
    if (!target) return
    const { store } = window
    // Focus can move between visible sessions without a bubbling click, e.g.
    // by tabbing into an address field or pressing its reload button.
    if (store.activeTabId !== tab.id) store.activeTabId = tab.id
    if (!tab.sshSftpSplitView || !this.canSplitView()) return
    // Changing tab.pane here would also trigger a directory refresh.
    const pane = target.classList.contains('sftp-wrap') ? paneMap.fileManager : paneMap.terminal
    if (store.splitPaneFocus?.id !== tab.id || store.splitPaneFocus.pane !== pane) {
      store.splitPaneFocus = { id: tab.id, pane }
    }
  }

  componentDidUpdate () {
    const { tab, activeTabId } = this.props
    const { store } = window
    if (store.splitPaneFocus?.id === tab.id &&
      (activeTabId !== tab.id || !tab.sshSftpSplitView || !this.canSplitView())) {
      store.splitPaneFocus = null
    }
  }

  onDrop = (e: DragEvent) => {
    this.clearCls()
    dropTab(e, this.props.tab.batch)
  }

  clearCls = () => {
    this.getDom()?.classList.remove('drag-over')
  }

  addCls = () => {
    this.getDom()?.classList.add('drag-over')
  }

  onDragEnter = () => {
    this.addCls()
  }

  onDragLeave = () => {
    this.clearCls()
  }

  onDragEnd = (e: DragEvent) => {
    this.clearCls()
    e && e.dataTransfer && e.dataTransfer.clearData()
  }

  setCwd = (cwd: string) => {
    this.setState({
      cwd
    })
  }

  toggleCheckSftpPathFollowSsh = () => {
    this.setState(prevState => ({
      sftpPathFollowSsh: !prevState.sftpPathFollowSsh
    }))
  }

  editTab = (up: Partial<StoreTab>) => {
    const {
      tab,
      editTab
    } = this.props
    editTab(
      tab.id,
      up
    )
  }

  onChangePane = (pane: string) => {
    const update = {
      pane
    }
    if (pane === paneMap.fileManager) {
      this.setState({
        enableSftp: true
      })
    }
    this.editTab(update)
  }

  computePosition = () => {
    return {
      left: 0,
      top: 0
    }
  }

  get terminalVisible () {
    const { pane, sshSftpSplitView, type } = this.props.tab
    if (type === terminalFtpType) return false
    return pane === paneMap.terminal || (!!sshSftpSplitView && this.canSplitView())
  }

  // Broadcast destinations belong to a window, so exclude broadcastInput.
  getMovePreferences = () => pick(this.state, [
    'sftpPathFollowSsh', 'wrapDisabled', 'terminalOverrides', 'split'
  ])

  renderTerminals = (percent: number) => {
    const {
      sessionOptions,
      sftpPathFollowSsh,
      broadcastInput
    } = this.state
    const {
      tab
    } = this.props
    const {
      pane, type
    } = tab
    if (type === terminalWebType) {
      const webProps = {
        tab,
        width: this.props.width,
        height: this.props.height,
        reloadTab: this.props.reloadTab
      }
      return (
        <LazyBoundary>
          <WebSession
            {...webProps}
          />
        </LazyBoundary>
      )
    }
    if (isNativeRdpTab(tab)) {
      return <NativeRdpSession tab={tab} editTab={this.props.editTab} />
    }
    if (isDesktopViewer(type)) {
      if (type === terminalRemoteType && window.et.isWebApp) {
        return <div className='pd2' role='alert'>{e('openBookmarkInDesktop')}</div>
      }
      const remoteProps = {
        tab: this.props.tab,
        ...pick(this.props, [
          'resolutions',
          'height',
          'width',
          'tabsHeight',
          'leftSidePanelWidth',
          'pinned',
          'openedSideBar',
          'delTab',
          'config',
          'reloadTab',
          'editTab',
          'fullscreen'
        ]),
        ...pick(
          this,
          [
            'fullscreenIcon'
          ])
      }
      const Viewer = desktopViewers[type]
      return (
        <LazyBoundary>
          <Viewer {...remoteProps} />
        </LazyBoundary>
      )
    }

    if (type === terminalFtpType) {
      const ftpProps = {
        ...this.props,
        // Standalone FTP has a tab strip but no terminal control bar.
        height: this.props.height - this.props.tabsHeight,
        ...pick(this, [
          'onChangePane',
          'setCwd'
        ]),
        isFtp: true
      }
      return (
        <Sftp
          {...ftpProps}
        />
      )
    }

    const cls = this.terminalVisible ? 'terms-box' : 'terms-box hide'
    const {
      width,
      height
    } = this.paneSize(percent)
    const logName = sanitizeFilename(`${tab.title ? tab.title + '_' : ''}${tab.host ? tab.host + '_' : ''}${tab.id}`)
    const pops = {
      ...this.props,
      sftpPathFollowSsh,
      themeConfig: window.store.getThemeConfig(),
      config: {
        ...this.props.config,
        terminalType: this.props.config.terminalType ?? defaultSettings.terminalType,
        sshReadyTimeout: this.props.config.sshReadyTimeout ?? defaultSettings.sshReadyTimeout,
        mouseEventsRequireAlt: !!this.props.config.mouseEventsRequireAlt,
        ...this.state.terminalOverrides
      },
      broadcastInput,
      pane,
      ...pick(
        this,
        [
          'getMovePreferences',
          'onChangePane',
          'setCwd'
        ]),
      ...this.computePosition(),
      width,
      height
    }
    return (
      <div
        className={cls}
        style={{
          width,
          height
        }}
      >
        <Term
          logName={logName}
          sessionOptions={sessionOptions}
          {...pops}
        />
      </div>
    )
  }

  isNotTerminalType = () => {
    const { type } = this.props.tab
    return isDesktopViewer(type) ||
      type === terminalWebType ||
      type === terminalTelnetType ||
      type === terminalFtpType
  }

  paneSize = (percent: number) => {
    const { width } = this.props
    const height = this.props.computeHeight(this.props.height)
    const direction = this.getSplitDirection()
    return {
      width: direction === 'leftRight' ? width * percent / 100 : width,
      height: direction === 'topDown' ? height * percent / 100 : height
    }
  }

  renderSftp = (percent: number) => {
    const {
      sessionOptions,
      enableSftp,
      sftpPathFollowSsh,
      cwd
    } = this.state
    const { pane, id, sshSftpSplitView } = this.props.tab
    if (
      this.isNotTerminalType() ||
      this.isSftpDisabled()
    ) {
      return null
    }
    const split = sshSftpSplitView && this.canSplitView()
    const cls = pane === paneMap.fileManager || split ? '' : 'hide'
    const exts = {
      ...this.props,
      sftpPathFollowSsh,
      sshSftpSplitView: split,
      cwd,
      pid: id,
      enableSftp,
      sessionOptions,
      hideLocal: this.state.split.hideLocal && split,
      pane,
      ...this.paneSize(percent)
    }
    return (
      <div className={cls}>
        <Sftp
          {...exts}
        />
      </div>
    )
  }

  handleFullscreen = () => {
    // Make this tab the active tab before fullscreening
    window.store.activeTabId = this.props.tab.id
    window.store.toggleSessFullscreen(true)
  }

  toggleBroadcastInput = () => {
    this.setState({
      broadcastInput: !this.state.broadcastInput
    })
  }

  toggleKeepalive = () => {
    const term = getTerminalRef(this.props.tab.id)
    if (isTerminalMoving(this.props.tab.id, term)) {
      return message.warning('Wait for the tab to finish moving before changing keepalive.')
    }
    if (!term?.attachAddon) return
    // The flag lives on the tab (not in this component's state) so the
    // toolbar icon and the MCP set_electerm_terminal_keepalive tool share
    // one source of truth — an MCP-driven change must light the icon up.
    const enabled = term.toggleKeepalive()
    this.editTab({ keepaliveEnabled: enabled })
    return undefined
  }

  handleExitGracefully = () => {
    getTerminalRef(this.props.tab.id)?.exitGracefully()
  }

  handleOpenSearch = () => {
    getTerminalRef(this.props.tab.id)?.toggleSearch()
  }

  // touch-only: the toolbar menu icon opens the same context menu a right
  // click (or a long press) does, anchored just below the icon itself
  handleOpenContextMenu = (evt: MouseEvent) => {
    const term = getTerminalRef(this.props.tab.id)
    if (!term) {
      return
    }
    const rect = evt.currentTarget.getBoundingClientRect()
    term.openContextMenuAtPoint(rect.left, rect.bottom)
  }

  handleZoomFontSize = (v: number) => {
    const term = getTerminalRef(this.props.tab.id)
    if (!term?.term) {
      return
    }
    term.zoom(v)
    term.term.focus()
  }

  handleTerminalSettingChange = <K extends keyof Overrides> (name: K, value: Overrides[K]) => {
    this.setState(prev => {
      const terminalOverrides = { ...prev.terminalOverrides }
      if (value === undefined) {
        delete terminalOverrides[name]
      } else {
        terminalOverrides[name] = value
      }
      return { terminalOverrides }
    }, () => {
      getTerminalRef(this.props.tab.id)?.term?.focus()
    })
  }

  toggleWrap = () => {
    const termRef = getTerminalRef(this.props.tab.id)
    if (!termRef?.term) {
      return
    }
    const next = !this.state.wrapDisabled
    // DECAWM escape sequence: ?7l = disable wrap, ?7h = enable wrap
    termRef.term.write(next ? '\x1b[?7l' : '\x1b[?7h')
    this.setState({ wrapDisabled: next }, () => termRef.term?.focus())
  }

  fullscreenIcon = () => {
    const title = e('fullscreen')
    return (
      <Tooltip title={title} placement='bottomLeft'>
        <FullscreenOutlined
          className='mg1r icon-info iblock pointer spliter fullscreen-control-icon'
          onClick={this.handleFullscreen}
        />
      </Tooltip>
    )
  }

  isSsh = () => {
    const { tab } = this.props
    return tab.authType
  }

  get maxTerminalSize () {
    const direction = this.getSplitDirection()
    const { width, height, computeHeight, tab } = this.props
    if (direction === 'topDown') {
      return Math.max(20, Math.min(80, 100 - minSftpHeight * 100 / computeHeight(height)))
    }
    if (direction === 'leftRight') {
      // Reserve space per visible file pane regardless of window height.
      // On narrow screens keep at least the 20–40% terminal range adjustable.
      const count = tab.host && !this.state.split.hideLocal ? 2 : 1
      return Math.max(40, Math.min(80, 100 - count * minFilePaneWidth * 100 / width))
    }
    return 80
  }

  // A saved proportion may come from a taller window or a side-by-side layout.
  // Start each interaction at the rendered divider, even when clamped.
  get terminalSize () {
    return Math.min(this.state.split.size, this.maxTerminalSize)
  }

  renderViews = () => {
    if (this.isNotTerminalType()) return this.renderTerminals(100)
    const direction = this.getSplitDirection()
    const split = direction !== 'tabed'
    const horizontal = direction === 'leftRight'
    const reverse = split && this.isSplitReversed()
    const terminal = split
      ? this.terminalSize
      : this.props.tab.pane === paneMap.fileManager ? 0 : 100
    // Reverse only the flex direction so both live connections stay mounted.
    const style: CSSProperties = {
      width: this.props.width,
      height: this.props.computeHeight(this.props.height),
      flexDirection: horizontal
        ? reverse ? 'row-reverse' : 'row'
        : reverse ? 'column-reverse' : 'column'
    }
    return (
      <div className={split ? 'session-split-view' : 'not-split-view'} style={style}>
        <div className='session-panel' style={{ flexBasis: terminal + '%' }}>
          {this.renderTerminals(terminal)}
        </div>
        {split && (
          <DragHandle
            className='session-divider'
            focusOnDrag={false}
            axis={horizontal ? 'x' : 'y'}
            aria-label={e('sshSftpSplitView')}
            min={reverse ? 100 - this.maxTerminalSize : 20}
            max={reverse ? 80 : this.maxTerminalSize}
            value={reverse ? 100 - terminal : terminal}
            getSavedValue={() => reverse ? 100 - this.state.split.size : this.state.split.size}
            onResize={(value, finished) => this.updateSplit({ size: reverse ? 100 - value : value }, finished)}
          />
        )}
        <div className='session-panel' style={{ flexBasis: (100 - terminal) + '%' }}>
          {this.renderSftp(100 - terminal)}
        </div>
      </div>
    )
  }

  render () {
    const { tab, activeTabId } = this.props
    const { pane } = tab
    const isActive = tab.id === activeTabId
    const cls = classnames(
      'term-sftp-box',
      pane,
      {
        'is-transporting': this.props.tab.isTransporting
      },
      {
        'disable-ssh': this.props.tab.enableSsh === false
      }
    )
    const divProps = {
      className: cls,
      'data-touch-drop': 'tab',
      onDragEnter: this.onDragEnter,
      onDragLeave: this.onDragLeave,
      onDrop: this.onDrop,
      onDragEnd: this.onDragEnd,
      onPointerDownCapture: this.focusSessionPane,
      onFocusCapture: this.focusSessionPane,
      onClick: this.handleClick
    }
    return (
      <div
        ref={this.domRef}
        {...divProps}
      >
        <SessionControl
          tab={this.props.tab}
          isActive={isActive}
          isMobile={window.store.isMobile}
          isTouchDevice={window.store.isTouchDevice}
          isDisabled={this.isDisabled()}
          isSshDisabled={this.isSshDisabled()}
          isNotTerminalType={this.isNotTerminalType()}
          canSplitView={this.canSplitView()}
          split={this.state.split}
          updateSplit={this.updateSplit}
          sftpPathFollowSsh={this.state.sftpPathFollowSsh}
          keepaliveEnabled={!!this.props.tab.keepaliveEnabled}
          broadcastInput={this.state.broadcastInput}
          wrapDisabled={this.state.wrapDisabled}
          config={this.props.config}
          terminalOverrides={this.state.terminalOverrides}
          onTerminalSettingChange={this.handleTerminalSettingChange}
          rightClickBehavior={getRightClickBehavior(this.props.config)}
          onChangePane={(pane) => this.onChangePane(pane)}
          toggleCheckSftpPathFollowSsh={this.toggleCheckSftpPathFollowSsh}
          onSshSftpSplitView={this.handleSshSftpSplitView}
          toggleKeepalive={this.toggleKeepalive}
          toggleBroadcastInput={this.toggleBroadcastInput}
          toggleWrap={this.toggleWrap}
          onFullscreen={this.handleFullscreen}
          onZoomFontSize={this.handleZoomFontSize}
          onOpenSearch={this.handleOpenSearch}
          onOpenContextMenu={this.handleOpenContextMenu}
          onExitGracefully={this.handleExitGracefully}
        />
        {isActive && <TermSearch tab={tab} store={window.store} visible={this.terminalVisible} />}
        <Suspense fallback={null}>
          {this.renderViews()}
        </Suspense>
      </div>
    )
  }
}
