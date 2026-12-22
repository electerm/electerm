/**
 * Session control bar — pane tabs and action icons.
 * On mobile a menu icon is shown; clicking it toggles the control icons.
 */
import { useEffect, useState } from 'react'
import {
  CheckOutlined,
  DownOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  MoreOutlined
} from '@ant-design/icons'
import { Dropdown, Popover, Tooltip } from 'antd'
import { auto } from 'manate/react'
import classnames from 'classnames'
import {
  paneMap,
  connectionMap,
  statusMap,
  terminalSerialType
} from '../../common/constants'
import SessionMenuSettings from './session-menu-settings'
import { SplitViewIcon } from '../icons/split-view'
import SessionIcon from './session-icon'
import { rightClickBehaviors } from '../../common/right-click-behavior'
import SshTunnelControl from './ssh-tunnel-control'
import SerialControl from './serial-control'
import './session-control.styl'

const e = window.translate

export default auto(function SessionControl (props) {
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

  const isSsh = !isTelnet && (tab.type === connectionMap.ssh || !!tab.authType)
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
    const controls = [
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

  function tool (name, title, onClick, cls, active) {
    return (
      <Tooltip title={title} placement='bottom'>
        <button
          type='button' className={classnames('sess-icon', cls, { active })}
          aria-label={title} aria-pressed={active} onClick={onClick}
        >
          <SessionIcon name={name} />
        </button>
      </Tooltip>
    )
  }

  function renderSftpPathFollowControl () {
    if (isDisabled || !((isSsh && tab.enableSsh) || isLocal)) return null
    return tool('follow', e('sftpPathFollowSsh'), toggleCheckSftpPathFollowSsh, 'sftp-follow-ssh-icon', sftpPathFollowSsh)
  }

  function renderSplitToggle () {
    if (isMobile) {
      return null
    }
    if (!canSplitView || isNotTerminalType || !showSshFeatures) {
      return null
    }
    const { terminalPosition, resolvedPosition, terminalSize, hideLocal } = props
    const { sshSftpSplitView } = tab
    const cls = classnames(
      'pointer sess-icon split-view-toggle',
      {
        active: sshSftpSplitView
      }
    )
    const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
    const positions = ['auto', 'left', 'right', 'top', 'bottom']
    const labels = zh
      ? ['自动布局', '终端在左', '终端在右', '终端在上', '终端在下']
      : ['Automatic', 'Terminal left', 'Terminal right', 'Terminal above', 'Terminal below']
    const automatic = terminalPosition === 'auto'
    const activeLabel = labels[positions.indexOf(resolvedPosition)]
    const title = sshSftpSplitView
      ? [automatic && (zh ? '自动' : 'Auto'), activeLabel + ' ' + Math.round(terminalSize) + '%', hideLocal && (zh ? '仅远程' : 'Remote only')].filter(Boolean).join(' · ')
      : e('sshSftpSplitView')
    const local = props.hideLocal ? (zh ? '显示本地窗格' : 'Show local pane') : (zh ? '隐藏本地窗格' : 'Hide local pane')
    const percent = Math.round(terminalSize)
    const items = positions.map((key, index) => ({
      key,
      label: (
        <span className='split-choice'>
          <SplitViewIcon position={key} />
          <span>
            {labels[index]}
            {key === 'auto' && <small>{zh ? '根据窗口宽高比切换方向' : 'Adapt to window proportions'}</small>}
          </span>
          {terminalPosition === key && <CheckOutlined />}
        </span>
      )
    }))
    if (tab.host) {
      items.push({ type: 'divider' }, {
        key: 'local',
        label: (
          <span className='split-choice'>
            {hideLocal ? <EyeOutlined /> : <EyeInvisibleOutlined />}
            {local}
          </span>
        )
      })
    }
    const renderMenu = menu => (
      <div className='split-options'>
        <div className='split-ratio'>
          <span>{zh ? '终端' : 'Terminal'} {percent}%</span>
          <span>SFTP {100 - percent}%</span>
          <div><i style={{ width: percent + '%' }} /></div>
        </div>
        {menu}
      </div>
    )
    return (
      <div className={classnames('split-tools', { enabled: sshSftpSplitView })}>
        <Tooltip title={title} placement='bottomLeft'>
          <button type='button' className={cls} aria-label={title} aria-pressed={sshSftpSplitView} onClick={onSshSftpSplitView}>
            <SplitViewIcon position={resolvedPosition} size={terminalSize} remoteOnly={hideLocal} />
            {sshSftpSplitView && automatic && <small>{zh ? '自动' : 'Auto'}</small>}
          </button>
        </Tooltip>
        {sshSftpSplitView && (
          <Dropdown
            trigger={['click']}
            classNames={{ root: 'split-layout-menu' }}
            popupRender={renderMenu}
            menu={{ items, selectable: true, selectedKeys: [terminalPosition], onClick: ({ key }) => props.selectLayout(key) }}
          >
            <button type='button' className='sess-icon pointer split-layout' aria-label={zh ? '分屏布局' : 'Split layout'}>
              <DownOutlined />
            </button>
          </Dropdown>
        )}
      </div>
    )
  }

  function renderKeepaliveIcon () {
    if (isSshDisabled || !showSshFeatures) return null
    return tool('pulse', e('keepalive'), toggleKeepalive, 'keepalive-icon', keepaliveEnabled)
  }

  function renderBroadcastIcon () {
    if (isSshDisabled || !showSshFeatures) return null
    return tool('broadcast', e('broadcastInput'), toggleBroadcastInput, 'broadcast-icon', broadcastInput)
  }

  function renderExitGracefullyIcon () {
    if (tab.type !== terminalSerialType) return null
    return tool('exit', e('exitGracefully'), onExitGracefully, 'exit-gracefully-icon')
  }

  function renderSshTunnelControl () {
    const isSshTab = tab.host && (!tab.type || tab.type === connectionMap.ssh)
    if (!isSshTab || isSshDisabled || tab.status !== statusMap.success) return null
    return <SshTunnelControl key={tab.id} tabId={tab.id} results={tab.sshTunnelResults} compact={isMobile} />
  }

  // control lines, received data view and raw send, see serial-control.jsx.
  // mobile has one icon that opens a panel: the toolbar is too narrow for
  // the row of controls
  function renderSerialControl () {
    if (tab.type !== terminalSerialType) {
      return null
    }
    return <SerialControl tabId={tab.id} encode={tab.encode} compact={isMobile} />
  }

  function renderSearchIcon () {
    return tool('search', e('search'), () => {
      setMenuOpen(false)
      onOpenSearch()
    }, 'anticon-search')
  }

  function renderFullscreenIcon () {
    return tool('fullscreen', e('fullscreen'), onFullscreen, 'fullscreen-control-icon')
  }

  function renderFontSizeIcons () {
    // touch screens have no ctrl +/- shortcut to resize the terminal font,
    // so the icons only show there — driven by store.isTouchDevice, which
    // follows the input the user is actually using (see main.jsx).
    if (!isTouchDevice) {
      return null
    }
    const cls = 'font-size-control-icon'
    return (
      <>
        {tool('minus', e('fontSize') + ' −', () => onZoomFontSize(-1), cls)}
        {tool('plus', e('fontSize') + ' +', () => onZoomFontSize(1), cls)}
      </>
    )
  }

  /**
   * Touch devices have no right click, so the terminal's context menu needs a
   * visible way in: this icon, next to the fullscreen icon on the desktop
   * toolbar and next to the three-dot toggle in the mobile one (see below).
   * Hidden when there is no menu to open — right click behaviour 'paste' and
   * 'passthrough' both drop the menu (see right-click-behavior.js), and the
   * setting only ever acts on the terminal pane.
   */
  function renderContextMenuIcon (inMobileBar) {
    if (
      !isTouchDevice ||
      rightClickBehavior !== rightClickBehaviors.context ||
      tab.pane !== paneMap.terminal
    ) {
      return null
    }
    const cls = classnames('context-menu-control-icon', { 'mobile-context-menu-toggle': inMobileBar })
    const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
    return tool('menu', zh ? '终端菜单' : 'Terminal menu', onOpenContextMenu, cls)
  }

  function renderTermControls (skipContextMenuIcon) {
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
          {isMobile ? <MoreOutlined /> : <SessionIcon name='settings' />}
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
    <div className='terminal-control session-toolbar'>
      {renderPaneControl()}
      {renderSftpPathFollowControl()}
      {renderSplitToggle()}
      {renderKeepaliveIcon()}
      {renderBroadcastIcon()}
      {renderSshTunnelControl()}
      {renderSerialControl()}
      {renderExitGracefullyIcon()}
      {renderMoreMenu()}
      {renderTermControls()}
    </div>
  )
})
