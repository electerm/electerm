import type { ChangeEvent, DragEvent, ReactNode } from 'react'
import type { StoreTab } from '../../store/init-state'
import type { ClientStore } from '../../types/platform'
import { Component } from '@electerm/manate/react/class-components'
import { refsTabs, getTerminalRef } from '../common/ref'
import {
  CloseOutlined,
  Loading3QuartersOutlined,
  BorderlessTableOutlined,
  LockOutlined,
  PushpinFilled,
  LoadingOutlined,
  BorderOutlined,
  BellFilled
} from '@ant-design/icons'
import {
  Tooltip,
  Dropdown,
  type MenuProps
} from 'antd'
import message from '../common/message'
import classnames from 'classnames'
import Input from '../common/input-auto-focus'
import formatSshTunnel, { sshTunnelStatusText } from '../../common/format-ssh-tunnel'
import { statusMap } from '../../common/constants'
import createName, { createTitleTag } from '../../common/create-title'
import { getOscTitle } from '../../common/osc-title.ts'
import isDark from '../../common/is-color-dark'
import { startTabDrag, endTabDrag, dropTab } from './on-tab-drop.ts'
import iconsMap from '../sys-menu/icons-map.tsx'
import { shortcutHandlers } from '../shortcuts/shortcut-handler.ts'
import getSourceBookmark from '../../common/get-source-bookmark'
import { terminalBellMode, terminalBellModes } from '../../common/tab-bell'
import { showOutputIcon } from '../../common/tab-attention'

const e = window.translate

interface TabProps extends Pick<ClientStore, 'config' | 'isMobile' | 'tabs'> {
  tab: StoreTab
  batch: number
  currentBatchTabId: string | undefined
  isLast: boolean
  tabIndex: number
  addTab(): void
}

class Tab extends Component<TabProps> {
  declare id: string

  constructor (props: TabProps) {
    super(props)
    this.id = 'tab-' + this.props.tab.id
    refsTabs.add(this.id, this)
  }

  getShortcut = shortcutHandlers.getShortcut

  componentWillUnmount () {
    refsTabs.remove(this.id)
  }

  handleClick = () => {
    window.store.clickTab(this.props.tab.id, this.props.batch)
  }

  handleDoubleClick = () => {
    const action = this.props.config?.tabDoubleClickAction
    if (action === 'close') {
      this.handleClose()
    } else if (action !== 'none') {
      this.handleDup()
    }
  }

  onMouseEnter = () => {
    const {
      tab,
      batch,
      currentBatchTabId
    } = this.props
    if (document.querySelector('.tab[data-dragging]')) {
      return
    }
    if (tab.id === currentBatchTabId) {
      return
    }
    window.store.clickTab(tab.id, batch)
  }

  handleDragStart = (e: DragEvent<globalThis.HTMLDivElement>) => {
    startTabDrag(e, this.props.tab)
    e.currentTarget.dataset.dragging = ''
  }

  handleDrop = (e: DragEvent) => dropTab(e, this.props.tab.batch, this.props.tab, true)

  handleReloadTab = async () => {
    const { tab, batch } = this.props
    const newTab = window.store.reloadTab(tab.id)
    if (newTab) {
      window.store.clickTab(newTab.id, batch)
    }
  }

  handleReloadAll = () => {
    window.store.reloadAllTabs()
  }

  handleDragEnd = (e: DragEvent<globalThis.HTMLDivElement>) => {
    delete e.currentTarget.dataset.dragging
    return endTabDrag(e, this.props.tab)
  }

  handleClose = () => {
    window.store.closeTab(this.props.tab.id)
  }

  handleDup = () => {
    window.store.duplicateTab(
      this.props.tab.id
    )
  }

  newTabOnSameConnection = () => {
    window.store.duplicateTab(this.props.tab.id, true)
  }

  cloneToNextLayout = () => {
    window.store.cloneToNextLayout(this.props.tab)
  }

  newTab = () => {
    if (window.store.hasNodePty) {
      this.props.addTab()
    } else {
      window.store.onNewSsh()
    }
  }

  doRename = () => {
    const { tab } = this.props
    tab.titleTemp = tab.title || ''
    tab.isEditting = true
  }

  handleBlur = () => {
    const { tab } = this.props
    const { titleTemp, title, host } = tab
    if (!titleTemp && !host) {
      return message.warning(e('titleEmptyWarn'))
    }
    delete tab.isEditting
    if (title === titleTemp) {
      delete tab.titleTemp
    } else {
      // only a real rename makes the title user-set, not an unchanged confirm
      delete tab.autoTitle
    }
    tab.title = titleTemp
    return undefined
  }

  handleChange = (e: ChangeEvent<globalThis.HTMLInputElement>) => {
    const { tab } = this.props
    const titleTemp = e.target.value
    tab.titleTemp = titleTemp
  }

  closeOther = () => {
    window.store.closeOtherTabs(this.props.tab.id)
  }

  closeTabsRight = () => {
    window.store.closeTabsRight(this.props.tab.id)
  }

  stopQuickCommand = () => {
    window.store.stopQuickCommand(this.props.tab.id)
  }

  togglePin = () => {
    const { tab } = this.props
    window.store.pinTab(tab.id, !tab.isPinned)
  }

  editBookmark = () => {
    const item = getSourceBookmark(this.props.tab, window.store)
    if (!item) {
      return
    }
    window.store.openBookmarkEdit(item)
  }

  renderContext = (): MenuProps['items'] => {
    const { tabs, tabIndex, tab } = this.props
    const len = tabs.length
    const index = tabIndex
    const noRight = index >= len - 1
    const reloadShortcut = this.getShortcut('app_reloadCurrentTab')
    const closeShortcut = this.getShortcut('app_closeCurrentTab')
    const cloneToNextShortcut = this.getShortcut('app_cloneToNextLayout')
    const duplicateShortcut = this.getShortcut('app_duplicateTab')
    const reloadAllShortcut = this.getShortcut('app_reloadAll')
    const qmRunning = !!window.store.runningQuickCommands[tab.id]
    const hasSourceBookmark = !!getSourceBookmark(tab, window.store)

    return [
      qmRunning && {
        key: 'stopQuickCommand',
        onClick: this.stopQuickCommand,
        icon: <BorderOutlined />,
        label: e('stopQuickCommand'),
        extra: this.getShortcut('app_stopQuickCommand'),
        danger: true
      },
      {
        key: 'handleClose',
        onClick: this.handleClose,
        icon: <iconsMap.CloseCircleOutlined />,
        label: e('close'),
        extra: closeShortcut
      },
      {
        key: 'closeOther',
        onClick: this.closeOther,
        icon: <iconsMap.CloseCircleOutlined />,
        label: e('closeOtherTabs')
      },
      !noRight && {
        key: 'closeTabsRight',
        onClick: this.closeTabsRight,
        icon: <iconsMap.CloseCircleOutlined />,
        label: e('closeTabRight')
      },
      {
        key: 'newTab',
        onClick: this.newTab,
        icon: <iconsMap.CodeOutlined />,
        label: e('newTab')
      },
      {
        key: 'handleDup',
        onClick: this.handleDup,
        icon: <iconsMap.CopyOutlined />,
        label: e('duplicate'),
        extra: duplicateShortcut
      },
      tab.status === statusMap.success && !!getTerminalRef(tab.id)?.sshShareToken && {
        key: 'newTabOnSameConnection',
        onClick: this.newTabOnSameConnection,
        icon: <iconsMap.CodeOutlined />,
        label: e('newTabOnSameConnection')
      },
      {
        key: 'cloneToNextLayout',
        onClick: this.cloneToNextLayout,
        icon: <iconsMap.CopyOutlined />,
        label: e('cloneToNextLayout'),
        extra: cloneToNextShortcut
      },
      {
        key: 'doRename',
        onClick: this.doRename,
        icon: <iconsMap.EditOutlined />,
        label: e('rename')
      },
      hasSourceBookmark && {
        key: 'editBookmark',
        onClick: this.editBookmark,
        icon: <iconsMap.ContainerOutlined />,
        label: e('edit') + ' ' + e('bookmarks')
      },
      !window.store.isMobile && {
        key: 'togglePin',
        onClick: this.togglePin,
        icon: tab.isPinned
          ? <iconsMap.PushpinFilled />
          : <iconsMap.PushpinOutlined />,
        label: tab.isPinned ? e('unpin') : e('pin')
      },
      {
        key: 'handleReloadTab',
        onClick: this.handleReloadTab,
        icon: <iconsMap.ReloadOutlined />,
        label: e('reload'),
        extra: reloadShortcut
      },
      {
        key: 'handleReloadAll',
        onClick: this.handleReloadAll,
        icon: <iconsMap.ReloadOutlined />,
        label: e('reloadAll'),
        extra: reloadAllShortcut
      }
    ].filter(item => item !== false)
  }

  renderEditting (tab: StoreTab, cls: string) {
    const {
      titleTemp
    } = tab
    return (
      <div className={cls + ' pd1x'}>
        <Input
          value={titleTemp}
          onChange={this.handleChange}
          onBlur={this.handleBlur}
          onPressEnter={this.handleBlur}
        />
      </div>
    )
  }

  renderTitle = (sshTunnelResults: NonNullable<StoreTab['sshTunnelResults']>, title: ReactNode) => {
    const list = sshTunnelResults.map(({ id, sshTunnel, status, error }, i) => {
      const statusText = sshTunnelStatusText(status)
      return (
        <div key={id || i} className='ssh-tunnel-item'>
          {sshTunnel.name && `[${sshTunnel.name}] `}{formatSshTunnel(sshTunnel)}
          {statusText && ` · ${statusText}`}{error && ` · ${error}`}
        </div>
      )
    })
    return (
      <>
        <div>{title}</div>
        <div className='ssh-tunnel-list-wrapper'>
          {list}
        </div>
      </>
    )
  }

  renderCloseIcon () {
    return (
      <span className='tab-close pointer' data-touch-ignore onClick={this.handleClose}>
        <CloseOutlined />
      </span>
    )
  }

  render () {
    const {
      isLast,
      tab,
      currentBatchTabId,
      config
    } = this.props
    const {
      id,
      isEditting,
      status,
      isTransporting,
      sshTunnelResults
    } = tab
    const terminalOnData = window.store.tabActivity.get(id)?.type
    const active = id === currentBatchTabId
    const bellIcon = !active && window.store.ringingTabIds.has(id) &&
      terminalBellMode(config?.terminalBell) !== terminalBellModes.off
    const outputIcon = showOutputIcon({
      mode: config?.unseenTabOutput,
      terminalOnData,
      unseen: !active && window.store.unseenTabIds.has(id)
    })
    const activeAll = id === window.store.activeTabId
    const cls = classnames(
      `tab-${id}`,
      'tab',
      { active },
      { 'active-all': activeAll },
      {
        'tab-last': isLast
      },
      status
    )
    const title = createName(tab, true, config)
    const oscTitle = getOscTitle(tab, config?.useTerminalControlledTitle, config?.hideIP)
    const tooltipLabel = oscTitle
      ? <><div className='tab-osc-tooltip'><bdi>{oscTitle}</bdi></div>{title}</>
      : title
    const tooltipTitle = status === statusMap.success && sshTunnelResults?.length
      ? this.renderTitle(sshTunnelResults, tooltipLabel)
      : tooltipLabel
    if (isEditting) {
      return this.renderEditting(tab, cls)
    }
    const { tabCount, icon, color = '#0088cc' } = tab
    const runningQm = window.store.runningQuickCommands[id]
    const styleTag = typeof color === 'string' && color
      ? {
          background: color,
          color: isDark(color) ? '#fff' : '#000'
        }
      : {}
    return (
      <Tooltip
        title={tooltipTitle}
        placement='top'
      >
        <div
          className={cls}
          draggable
          data-touch-drag='tab'
          data-id={id}
          data-pinned={tab.isPinned || undefined}
          onMouseEnter={config?.switchTabOnHover ? this.onMouseEnter : undefined}
          onDragStart={this.handleDragStart}
          onDragEnd={this.handleDragEnd}
          onDrop={this.props.isMobile ? this.handleDrop : undefined}
        >
          <Dropdown menu={{ items: this.renderContext() }} trigger={['contextMenu']}>
            <div
              className='tab-title elli'
              data-touch-menu
              onClick={this.handleClick}
              onDoubleClick={this.handleDoubleClick}
            >
              {
                status === 'error' && (
                  <Loading3QuartersOutlined
                    className='pointer tab-reload mg1r' data-touch-ignore
                    onClick={event => {
                      // A bubbling click would reactivate this tab by its old id after reload.
                      event.stopPropagation()
                      this.handleReloadTab()
                    }}
                    title={e('reload')}
                  />
                )
              }
              <span className='tab-title'>
                {!(config && config.disableTabIndex)
                  ? (
                    <span className='iblock mg1r tab-count' style={styleTag}>{tabCount}</span>
                    )
                  : null}
                {tab.isPinned && <PushpinFilled className='tab-pin' />}
                {typeof icon === 'string' && icon && createTitleTag({
                  icon,
                  color: typeof tab.color === 'string' ? tab.color : undefined
                })}
                {
                  runningQm && (
                    <LoadingOutlined
                      className='tab-qm-running mg1r'
                      title={runningQm.name}
                    />
                  )
                }
                <span className='mg1r tab-title-labels'>
                  {oscTitle && (
                    <>
                      <bdi className='tab-osc-title'>{oscTitle}</bdi>
                      <span className='tab-osc-sep'>·</span>
                    </>
                  )}
                  <span className='tab-title-text'>{title}</span>
                </span>
              </span>
            </div>
          </Dropdown>
          <div className={'tab-status ' + status} />
          {isTransporting && <div className='tab-traffic' />}
          {outputIcon && <BorderlessTableOutlined className='tab-terminal-feed' />}
          {terminalOnData === 'password' && <LockOutlined className='tab-terminal-feed password' />}
          {bellIcon && <BellFilled className='tab-bell-icon' />}
          {
            this.renderCloseIcon()
          }
        </div>
      </Tooltip>
    )
  }
}

export default Tab
