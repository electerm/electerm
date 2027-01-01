/**
 * Session control bar — pane tabs and action icons.
 * On mobile a menu icon is shown; clicking it toggles the control icons.
 */
import { useEffect, useState, type MouseEvent } from 'react'
import {
  SearchOutlined,
  FullscreenOutlined,
  PaperClipOutlined,
  ApartmentOutlined,
  MoreOutlined,
  MenuOutlined,
  LogoutOutlined,
  PlusOutlined,
  MinusOutlined
} from '@ant-design/icons'
import { Popover, Tooltip } from 'antd'
import { auto } from '@electerm/manate/react'
import classnames from 'classnames'
import {
  paneMap,
  type Pane,
  connectionMap,
  statusMap,
  terminalSerialType
} from '../../common/constants'
import type { StoreTab } from '../../store/init-state'
import type { TerminalSnapshot } from '../../types/tab-move'
import SessionMenuSettings, { type SessionMenuSettingsProps } from './session-menu-settings'
import { SplitViewIcon } from '../icons/split-view'
import { HeartbeatIcon } from '../icons/heartbeat'
import { rightClickBehaviors } from '../../common/right-click-behavior'
import SshTunnelControl from './ssh-tunnel-control'
import SerialControl from './serial-control'
import './session-control.styl'

const e = window.translate

type Preferences = TerminalSnapshot['preferences']

interface Props extends Preferences {
  tab: StoreTab
  isActive: boolean
  isMobile: boolean
  isTouchDevice: boolean
  isDisabled: boolean
  isSshDisabled: boolean
  isNotTerminalType: boolean
  canSplitView: boolean
  updateSplit: SessionMenuSettingsProps['updateSplit']
  keepaliveEnabled: boolean
  broadcastInput: boolean
  config: SessionMenuSettingsProps['config']
  onTerminalSettingChange: SessionMenuSettingsProps['onChange']
  rightClickBehavior: keyof typeof rightClickBehaviors
  onChangePane(pane: 'terminal' | 'fileManager'): void
  toggleCheckSftpPathFollowSsh(): void
  onSshSftpSplitView(): void
  toggleKeepalive(): void
  toggleBroadcastInput(): void
  toggleWrap(): void
  onFullscreen(): void
  onOpenSearch(): void
  onOpenContextMenu(event: MouseEvent<globalThis.HTMLSpanElement>): void
  onExitGracefully(): void
  onZoomFontSize(delta: -1 | 1): void
}

export default auto(function SessionControl (props: Props) {
  const {
    tab,
    isActive,
    isMobile,
    isTouchDevice,
    isDisabled,
    isSshDisabled,
    isNotTerminalType,
    canSplitView,
    split,
    updateSplit,
    sftpPathFollowSsh,
    keepaliveEnabled,
    broadcastInput,
    wrapDisabled,
    config,
    terminalOverrides,
    onTerminalSettingChange,
    rightClickBehavior,
    onChangePane,
    toggleCheckSftpPathFollowSsh,
    onSshSftpSplitView,
    toggleKeepalive,
    toggleBroadcastInput,
    toggleWrap,
    onFullscreen,
    onOpenSearch,
    onOpenContextMenu,
    onExitGracefully,
    onZoomFontSize
  } = props

  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (!isActive) setMenuOpen(false)
  }, [isActive])

  const isTelnet = tab.type === connectionMap.telnet
  if (isNotTerminalType && !isTelnet) {
    return null
  }

  const isSsh = !isTelnet && !!tab.authType
  const isLocal = !isSsh && (tab.type === connectionMap.local || !tab.type)
  const showSshFeatures = isSsh || isLocal

  // ---- sub-renderers ----

  function renderPaneControl () {
    if (isDisabled || isTelnet) {
      return null
    }
    const { sshSftpSplitView, pane } = tab
    if (sshSftpSplitView && canSplitView) {
      return null
    }
    const types = [
      paneMap.terminal,
      paneMap.fileManager
    ]
    const controls: Pane[] = [
      isSsh ? paneMap.ssh : paneMap.terminal
    ]
    if (isSsh || isLocal) {
      controls.push(isSsh ? paneMap.sftp : paneMap.fileManager)
    }
    return (
      <div className='term-sftp-tabs fleft'>
        {
          controls.map((type, i) => {
            const cls = classnames(
              'type-tab',
              type,
              {
                active: types[i] === pane
              }
            )
            return (
              <span
                className={cls}
                key={type + '_' + i}
                onClick={() => onChangePane(types[i])}
              >
                <span className='type-tab-txt'>
                  {e(type)}
                  <span className='type-tab-line' />
                </span>
              </span>
            )
          })
        }
      </div>
    )
  }

  function renderSftpPathFollowControl () {
    if (isDisabled) {
      return null
    }
    const { enableSsh } = tab
    const checkTxt = e('sftpPathFollowSsh')
    const checkProps = {
      onClick: toggleCheckSftpPathFollowSsh,
      className: classnames(
        'sftp-follow-ssh-icon sess-icon pointer',
        {
          active: sftpPathFollowSsh
        }
      )
    }
    return (
      <>
        {
          (isSsh && enableSsh) || isLocal
            ? (
              <Tooltip title={checkTxt}>
                <span {...checkProps}>
                  <PaperClipOutlined />
                </span>
              </Tooltip>
              )
            : null
        }
      </>
    )
  }

  function renderSplitToggle () {
    if (isMobile) {
      return null
    }
    if (!canSplitView || isNotTerminalType || !showSshFeatures) {
      return null
    }
    const title = e('sshSftpSplitView')
    const { sshSftpSplitView } = tab
    const cls = classnames(
      'pointer sess-icon split-view-toggle',
      {
        active: sshSftpSplitView
      }
    )
    return (
      <Tooltip title={title} placement='bottomLeft'>
        <span
          className={cls}
          onClick={onSshSftpSplitView}
        >
          <SplitViewIcon />
        </span>
      </Tooltip>
    )
  }

  function renderKeepaliveIcon () {
    if (isSshDisabled || !showSshFeatures) {
      return null
    }
    const title = e('keepalive')
    const iconProps = {
      className: classnames('sess-icon pointer keepalive-icon', {
        active: keepaliveEnabled
      }),
      onClick: toggleKeepalive
    }
    return (
      <Tooltip title={title}>
        <HeartbeatIcon {...iconProps} />
      </Tooltip>
    )
  }

  function renderBroadcastIcon () {
    if (isSshDisabled || !showSshFeatures) {
      return null
    }
    const title = e('broadcastInput')
    const iconProps = {
      className: classnames('sess-icon pointer broadcast-icon', {
        active: broadcastInput
      }),
      onClick: toggleBroadcastInput
    }
    return (
      <Tooltip title={title}>
        <ApartmentOutlined {...iconProps} />
      </Tooltip>
    )
  }

  function renderExitGracefullyIcon () {
    if (tab.type !== terminalSerialType) {
      return null
    }
    const title = e('exitGracefully')
    return (
      <Tooltip title={title}>
        <LogoutOutlined
          className='sess-icon pointer exit-gracefully-icon'
          onClick={onExitGracefully}
        />
      </Tooltip>
    )
  }

  function renderSshTunnelControl () {
    const isSshTab = tab.host && (!tab.type || tab.type === connectionMap.ssh)
    if (!isSshTab || isSshDisabled || tab.status !== statusMap.success) return null
    return <SshTunnelControl key={tab.id} tabId={tab.id} results={tab.sshTunnelResults} compact={isMobile} />
  }

  // control lines, received data view and raw send, see serial-control.tsx.
  // mobile has one icon that opens a panel: the toolbar is too narrow for
  // the row of controls
  function renderSerialControl () {
    if (tab.type !== terminalSerialType) {
      return null
    }
    return <SerialControl tabId={tab.id} encode={tab.encode} compact={isMobile} />
  }

  function renderSearchIcon () {
    const title = e('search')
    return (
      <Tooltip title={title} placement='bottomLeft'>
        <SearchOutlined
          className='mg1r icon-info iblock pointer spliter'
          onClick={() => {
            setMenuOpen(false)
            onOpenSearch()
          }}
        />
      </Tooltip>
    )
  }

  function renderFullscreenIcon () {
    const title = e('fullscreen')
    return (
      <Tooltip title={title} placement='bottomLeft'>
        <FullscreenOutlined
          className='mg1r icon-info iblock pointer spliter fullscreen-control-icon'
          onClick={onFullscreen}
        />
      </Tooltip>
    )
  }

  function renderFontSizeIcons () {
    // touch screens have no ctrl +/- shortcut to resize the terminal font,
    // so the icons only show there — driven by store.isTouchDevice, which
    // follows the input the user is actually using (see main.jsx).
    if (!isTouchDevice) {
      return null
    }
    const cls = 'mg1r icon-info iblock pointer spliter font-size-control-icon'
    return (
      <>
        <MinusOutlined
          className={cls}
          onClick={() => onZoomFontSize(-1)}
        />
        <PlusOutlined
          className={cls}
          onClick={() => onZoomFontSize(1)}
        />
      </>
    )
  }

  /**
   * Touch devices have no right click, so the terminal's context menu needs a
   * visible way in: this icon, next to the fullscreen icon on the desktop
   * toolbar and next to the three-dot toggle in the mobile one (see below).
   * Hidden when there is no menu to open — right click behaviour 'paste' and
   * 'passthrough' both drop the menu (see right-click-behavior.ts), and the
   * setting only ever acts on the terminal pane.
   */
  function renderContextMenuIcon (inMobileBar?: boolean) {
    if (
      !isTouchDevice ||
      rightClickBehavior !== rightClickBehaviors.context ||
      tab.pane !== paneMap.terminal
    ) {
      return null
    }
    const cls = classnames(
      'iblock pointer spliter context-menu-control-icon',
      inMobileBar ? 'mobile-context-menu-toggle' : 'mg1r icon-info'
    )
    return (
      <MenuOutlined
        className={cls}
        onClick={onOpenContextMenu}
      />
    )
  }

  function renderTermControls (skipContextMenuIcon?: boolean) {
    const { pane } = tab
    if (pane !== paneMap.terminal) {
      return null
    }
    return (
      <div className='fright term-controls'>
        {renderFontSizeIcons()}
        {skipContextMenuIcon ? null : renderContextMenuIcon()}
        {renderFullscreenIcon()}
        {renderSearchIcon()}
      </div>
    )
  }

  function renderMoreMenu () {
    const showSettings = !isSshDisabled && (tab.pane === paneMap.terminal || (canSplitView && tab.sshSftpSplitView))
    if (!isMobile && !showSettings) return null
    const extraIcons = isActive && isMobile && (
      <div className='mobile-control-icons'>
        {renderSftpPathFollowControl()}
        {renderKeepaliveIcon()}
        {renderBroadcastIcon()}
        {renderExitGracefullyIcon()}
        {renderSerialControl()}
        {renderSshTunnelControl()}
        {renderTermControls(true)}
      </div>
    )
    const settings = isActive && showSettings && (
      <SessionMenuSettings
        split={!isNotTerminalType && canSplitView && tab.sshSftpSplitView ? split : null}
        hasRemote={!!tab.host && tab.type !== terminalSerialType}
        updateSplit={updateSplit}
        config={config}
        overrides={terminalOverrides}
        wrapDisabled={wrapDisabled}
        toggleWrap={() => {
          setMenuOpen(false)
          toggleWrap()
        }}
        onChange={(name, value) => {
          setMenuOpen(false)
          onTerminalSettingChange(name, value)
        }}
      />
    )
    return (
      <Popover
        fresh
        content={<>{extraIcons}{settings}</>}
        trigger='click'
        placement={isMobile ? 'bottomRight' : 'bottomLeft'}
        open={isActive && menuOpen}
        onOpenChange={setMenuOpen}
      >
        <button
          type='button'
          className={classnames('session-more-toggle pointer', isMobile ? 'mobile-control-toggle' : 'sess-icon')}
          aria-label={e('settings')}
          aria-expanded={isActive && menuOpen}
          title={e('settings')}
        >
          <MoreOutlined />
        </button>
      </Popover>
    )
  }

  if (isMobile) {
    return (
      <div className='terminal-control mobile-session-control'>
        {renderPaneControl()}
        {renderContextMenuIcon(true)}
        {renderMoreMenu()}
      </div>
    )
  }

  // ---- desktop ----
  return (
    <div className='terminal-control fix'>
      {renderPaneControl()}
      {renderSftpPathFollowControl()}
      {renderSplitToggle()}
      {renderKeepaliveIcon()}
      {renderBroadcastIcon()}
      {renderMoreMenu()}
      {renderExitGracefullyIcon()}
      {renderSerialControl()}
      {renderSshTunnelControl()}
      {renderTermControls()}
    </div>
  )
})
