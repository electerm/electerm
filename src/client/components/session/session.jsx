/**
 * terminal/sftp wrapper
 */
import { createRef, lazy, Suspense } from 'react'
import { Component } from 'manate/react/class-components'
import Term from '../terminal/terminal.jsx'
import TermSearch from '../terminal/term-search'
import Sftp from '../sftp/sftp-entry'
import {
  FullscreenOutlined
} from '@ant-design/icons'
import { Tooltip } from 'antd'
import { pick } from 'lodash-es'
import classnames from 'classnames'
import {
  paneMap,
  terminalRdpType,
  terminalVncType,
  terminalWebType,
  terminalTelnetType,
  terminalFtpType,
  terminalSpiceType
} from '../../common/constants'
import { refs } from '../common/ref'
import sanitizeFilename from '../../common/sanitize-filename.js'
import { getRightClickBehavior } from '../../common/right-click-behavior.js'
import SessionControl from './session-control'
import NativeRdpSession from '../rdp/native-rdp-session.jsx'
import { isNativeRdpTab } from '../rdp/native-rdp.js'
import LazyBoundary from '../common/lazy-boundary'
import './session.styl'

const RdpSession = lazy(() => import('../rdp/rdp-session'))
const VncSession = lazy(() => import('../vnc/vnc-session'))
const WebSession = lazy(() => import('../web/web-session.jsx'))
const SpiceSession = lazy(() => import('../spice/spice-session'))
const e = window.translate
const splitKey = 'sftp.splitLayout'

function savedSplit () {
  try { return JSON.parse(window.localStorage.getItem(splitKey)) } catch {}
}

function initialSplit (tab) {
  const saved = savedSplit()
  const size = Number.isFinite(saved?.terminalSize) && saved.terminalSize >= 20 && saved.terminalSize <= 80
    ? saved.terminalSize
    : 50
  return {
    splitSize: [size, 100 - size],
    terminalPosition: ['auto', 'left', 'right', 'top', 'bottom'].includes(saved?.terminalPosition) ? saved.terminalPosition : 'top',
    hideLocal: !!tab.host && saved?.hideLocal === true
  }
}

export default class SessionWrapper extends Component {
  constructor (props) {
    super(props)
    this.domRef = createRef()
    this.state = {
      cwd: '',
      sftpPathFollowSsh: !!props.config.sftpPathFollowSsh,
      key: Math.random(),
      ...initialSplit(props.tab),
      sessionOptions: null,
      broadcastInput: false,
      wrapDisabled: false,
      terminalOverrides: {}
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

  rememberSplit = () => {
    const { splitSize, terminalPosition, hideLocal } = this.state
    try {
      window.localStorage.setItem(splitKey, JSON.stringify({
        terminalPosition,
        hideLocal: this.props.tab.host ? hideLocal : savedSplit()?.hideLocal,
        terminalSize: splitSize[0]
      }))
    } catch {}
  }

  selectLayout = position => {
    if (position === 'local') {
      this.setState(state => ({ hideLocal: !state.hideLocal }), this.rememberSplit)
    } else {
      this.setState({ terminalPosition: position }, this.rememberSplit)
    }
  }

  resolvedPosition = () => {
    const { terminalPosition } = this.state
    if (terminalPosition !== 'auto') return terminalPosition
    const { width, height } = this.props
    return width / height > this.minWithForSplit / this.minHeightForSplit ? 'left' : 'top'
  }

  reversed = () => ['right', 'bottom'].includes(this.resolvedPosition())

  getSplitDirection = () => {
    if (!this.props.tab.sshSftpSplitView || !this.canSplitView()) return 'tabed'
    return ['left', 'right'].includes(this.resolvedPosition()) ? 'leftRight' : 'topDown'
  }

  handleClick = () => {
    window.store.activeTabId = this.props.tab.id
  }

  focusSessionPane = (event) => {
    const { tab, currentBatchTabId } = this.props
    if (currentBatchTabId !== tab.id) return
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

  onDrop = (e) => {
    e.preventDefault()
    const { target } = e
    if (!target) {
      return
    }
    let fromTab
    try {
      fromTab = JSON.parse(e.dataTransfer.getData('fromFile'))
    } catch (e) {
      return
    }
    const onDropElem = this.getDom()
    const { batch } = this.props.tab
    if (!onDropElem || !fromTab || fromTab.batch === batch) {
      return
    }
    const { store } = window
    const { tabs } = store
    const t = tabs.find(t => t.id === fromTab.id)
    if (!t) {
      return
    }
    // Handle currentTab change if needed
    const fromBatch = fromTab.batch
    if (window.store[`activeTabId${fromBatch}`] === fromTab.id && fromBatch !== batch) {
      // Find next tab in the same batch
      const nextTab = tabs.find((t, i) =>
        t.id !== fromTab.id && t.batch === fromBatch
      )
      window.store[`activeTabId${fromBatch}`] = nextTab ? nextTab.id : ''
    }
    t.batch = batch
    this.clearCls()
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

  onDragLeave = (e) => {
    this.clearCls()
  }

  onDragEnd = (e) => {
    this.clearCls()
    e && e.dataTransfer && e.dataTransfer.clearData()
  }

  setCwd = (cwd) => {
    this.setState({
      cwd
    })
  }

  toggleCheckSftpPathFollowSsh = () => {
    this.setState(prevState => ({
      sftpPathFollowSsh: !prevState.sftpPathFollowSsh
    }))
  }

  editTab = (up) => {
    const {
      tab,
      editTab
    } = this.props
    editTab(
      tab.id,
      up
    )
  }

  onChangePane = pane => {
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

  computePosition = (index) => {
    return {
      left: 0,
      top: 0
    }
  }

  getWidth = () => {
    return this.props.width
  }

  renderTerminals = () => {
    const {
      sessionOptions,
      sftpPathFollowSsh,
      broadcastInput
    } = this.state
    const {
      tab
    } = this.props
    const {
      pane, type, sshSftpSplitView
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
    if (type === terminalRdpType || type === terminalVncType || type === terminalSpiceType) {
      const rdpProps = {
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
      if (type === terminalVncType) {
        return (
          <LazyBoundary>
            <VncSession
              {...rdpProps}
            />
          </LazyBoundary>
        )
      }
      if (type === terminalSpiceType) {
        return (
          <LazyBoundary>
            <SpiceSession
              {...rdpProps}
            />
          </LazyBoundary>
        )
      }

      return (
        <LazyBoundary>
          <RdpSession
            {...rdpProps}
          />
        </LazyBoundary>
      )
    }

    if (type === terminalFtpType) {
      const ftpProps = {
        ...this.props,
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

    const cls = pane === paneMap.terminal ||
      (sshSftpSplitView && this.canSplitView())
      ? 'terms-box'
      : 'terms-box hide'
    const {
      width,
      height
    } = this.calcTermWidthHeight()
    const logName = sanitizeFilename(`${tab.title ? tab.title + '_' : ''}${tab.host ? tab.host + '_' : ''}${tab.id}`)
    const pops = {
      ...this.props,
      sftpPathFollowSsh,
      themeConfig: window.store.getThemeConfig(),
      config: {
        ...this.props.config,
        mouseEventsRequireAlt: !!this.props.config.mouseEventsRequireAlt,
        ...this.state.terminalOverrides
      },
      broadcastInput,
      pane,
      ...pick(
        this,
        [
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
    return type === terminalRdpType ||
      type === terminalVncType ||
      type === terminalWebType ||
      type === terminalTelnetType ||
      type === terminalFtpType ||
      type === terminalSpiceType
  }

  calcSftpWidthHeight = () => {
    const { width } = this.props
    const height = this.props.computeHeight(this.props.height)
    if (!this.canSplitView() || !this.props.tab.sshSftpSplitView) {
      return {
        width,
        height
      }
    }
    const direction = this.getSplitDirection()
    const [, size2] = this.state.splitSize
    const w = direction === 'leftRight' ? size2 * width / 100 : width
    const h = direction === 'leftRight' ? height : size2 * height / 100
    return {
      width: w,
      height: h
    }
  }

  calcTermWidthHeight = () => {
    const width = this.getWidth()
    const height = this.props.computeHeight(
      this.props.height
    )
    if (!this.canSplitView() || !this.props.tab.sshSftpSplitView) {
      return {
        width,
        height
      }
    }
    const direction = this.getSplitDirection()
    const [size1] = this.state.splitSize
    const w = direction === 'leftRight' ? size1 * width / 100 : width
    const h = direction === 'leftRight' ? height : size1 * height / 100
    return {
      width: w,
      height: h
    }
  }

  renderSftp = () => {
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
    const cls = pane === paneMap.fileManager ||
    (sshSftpSplitView && this.canSplitView())
      ? ''
      : 'hide'
    const exts = {
      ...this.props,
      sftpPathFollowSsh,
      sshSftpSplitView,
      cwd,
      hideLocal: this.state.hideLocal && sshSftpSplitView && this.canSplitView(),
      pid: id,
      enableSftp,
      sessionOptions,
      pane,
      ...this.calcSftpWidthHeight()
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
    window.store.toggleSessFullscreen(true, this.props.tab.id)
  }

  toggleBroadcastInput = () => {
    this.setState({
      broadcastInput: !this.state.broadcastInput
    })
  }

  toggleKeepalive = () => {
    const term = refs.get('term-' + this.props.tab.id)
    if (!term) {
      return
    }
    // The flag lives on the tab (not in this component's state) so the
    // toolbar icon and the MCP set_electerm_terminal_keepalive tool share
    // one source of truth — an MCP-driven change must light the icon up.
    const enabled = term.toggleKeepalive()
    this.editTab({ keepaliveEnabled: enabled })
  }

  handleExitGracefully = () => {
    refs.get('term-' + this.props.tab.id)?.exitGracefully()
  }

  handleOpenSearch = () => {
    refs.get('term-' + this.props.tab.id)?.toggleSearch()
  }

  // touch-only: the toolbar menu icon opens the same context menu a right
  // click (or a long press) does, anchored just below the icon itself
  handleOpenContextMenu = (evt) => {
    const term = refs.get('term-' + this.props.tab.id)
    if (!term) {
      return
    }
    const rect = evt.currentTarget.getBoundingClientRect()
    term.openContextMenuAtPoint(rect.left, rect.bottom)
  }

  handleZoomFontSize = (v) => {
    const term = refs.get('term-' + this.props.tab.id)
    if (!term?.term) {
      return
    }
    term.zoom(v)
    term.term.focus()
  }

  handleTerminalSettingChange = (name, value) => {
    this.setState(prev => {
      const terminalOverrides = { ...prev.terminalOverrides }
      if (value === undefined) {
        delete terminalOverrides[name]
      } else {
        terminalOverrides[name] = value
      }
      return { terminalOverrides }
    }, () => {
      refs.get('term-' + this.props.tab.id)?.term?.focus()
    })
  }

  toggleWrap = () => {
    const termRef = refs.get('term-' + this.props.tab.id)
    if (!termRef?.term) {
      return
    }
    const next = !this.state.wrapDisabled
    // DECAWM escape sequence: ?7l = disable wrap, ?7h = enable wrap
    termRef.term.write(next ? '\x1b[?7l' : '\x1b[?7h')
    this.setState({ wrapDisabled: next }, () => termRef.term.focus())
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

  resizeSplit = (size, save) => {
    const terminal = Math.max(20, Math.min(80, size))
    this.setState({ splitSize: [terminal, 100 - terminal] }, save ? this.rememberSplit : undefined)
  }

  handleSplitPointerDown = event => {
    if (event.button !== 0 || !event.isPrimary) return
    const grip = event.currentTarget
    const horizontal = this.getSplitDirection() === 'leftRight'
    const bounds = grip.parentElement.getBoundingClientRect()
    const total = horizontal ? bounds.width : bounds.height
    if (!total) return
    const axis = horizontal ? 'clientX' : 'clientY'
    const start = event[axis]
    const from = this.state.splitSize[0]
    const scale = (this.reversed() ? -100 : 100) / total
    const sizeAt = e => from + (e[axis] - start) * scale
    const id = event.pointerId
    grip.setPointerCapture(id)
    grip.onpointermove = e => {
      if (e.pointerId === id) this.resizeSplit(sizeAt(e))
    }
    grip.onpointerup = e => {
      if (e.pointerId === id && e[axis] !== start) this.resizeSplit(sizeAt(e), true)
    }
    grip.onlostpointercapture = e => {
      if (e.pointerId !== id) return
      grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null
    }
  }

  handleSplitKey = event => {
    const horizontal = this.getSplitDirection() === 'leftRight'
    const keys = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const delta = (event.key === keys[0] ? -1 : 1) * (this.reversed() ? -1 : 1)
    this.resizeSplit(this.state.splitSize[0] + delta * (event.shiftKey ? 10 : 2), true)
  }

  renderViews = () => {
    if (this.isNotTerminalType()) return this.renderTerminals()
    const direction = this.getSplitDirection()
    const split = direction !== 'tabed'
    const horizontal = direction === 'leftRight'
    const reverse = split && this.reversed()
    const terminal = split
      ? this.state.splitSize[0]
      : this.props.tab.pane === paneMap.fileManager ? 0 : 100
    // Keep the same children mounted when switching axes or hiding a pane.
    // Both the divider and the contents use the same percentage of the live axis.
    const style = {
      width: this.props.width,
      height: this.props.computeHeight(this.props.height),
      flexDirection: (horizontal ? 'row' : 'column') + (reverse ? '-reverse' : '')
    }
    return (
      <div className={split ? 'session-split-view' : 'not-split-view'} style={style}>
        <div className='session-panel' style={{ flexBasis: terminal + '%' }}>
          {this.renderTerminals()}
        </div>
        <div
          className='session-divider' role='separator' hidden={!split}
          tabIndex={split ? 0 : -1}
          aria-label={e('sshSftpSplitView')}
          aria-orientation={horizontal ? 'vertical' : 'horizontal'}
          aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(reverse ? 100 - terminal : terminal)}
          onPointerDown={this.handleSplitPointerDown} onKeyDown={this.handleSplitKey}
        />
        <div className='session-panel' style={{ flexBasis: (100 - terminal) + '%' }}>
          {this.renderSftp()}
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
          selectLayout={this.selectLayout}
          terminalPosition={this.state.terminalPosition}
          resolvedPosition={this.resolvedPosition()}
          terminalSize={this.state.splitSize[0]}
          hideLocal={this.state.hideLocal}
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
        {isActive && <TermSearch tab={tab} store={window.store} />}
        <Suspense fallback={null}>
          {this.renderViews()}
        </Suspense>
      </div>
    )
  }
}
