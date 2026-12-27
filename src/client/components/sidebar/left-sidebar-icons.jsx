/**
 * renders the customizable far-left sidebar icons.
 *
 * which icons appear, and in what order, is driven by `iconIds`
 * (from config.leftSideBarIcons). The "about", "hide sidebar" and
 * "file transfer" icons are not customizable — they are rendered
 * directly by the parent (sidebar/index.jsx).
 */

import {
  AppstoreOutlined,
  BookOutlined,
  CloudSyncOutlined,
  DesktopOutlined,
  PictureOutlined,
  PieChartFilled,
  PlusCircleOutlined,
  SettingOutlined,
  ThunderboltOutlined
} from '@ant-design/icons'
import { Badge, Popover } from 'antd'
import SideIcon from './side-icon'
import QuickConnect from '../tabs/quick-connect'
import { settingMap, terminalRemoteLabel } from '../../common/constants'
import { normalizeLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'
import { hostStatusLabel } from '../electerm-remote/labels'

const e = window.translate

export default function LeftSidebarIcons (props) {
  const {
    iconIds,
    remoteConnectionCount,
    remoteHostStep,
    remoteActive,
    handleClickBookmark,
    onNewSsh,
    openSetting,
    openSettingSync,
    openTerminalThemes,
    openWidgetsModal,
    bookmarksActive,
    themeActive,
    settingActive,
    syncActive,
    widgetsActive,
    isSyncingSetting,
    widgetInstancesLength
  } = props

  const ids = normalizeLeftSideBarIcons(iconIds)
  const showCount = remoteHostStep === 'idle' || remoteConnectionCount > 0
  const waiting = remoteHostStep === 'listening'
  const statusColor = waiting ? 'yellow' : remoteHostStep === 'error' ? 'red' : 'blue'
  const remoteTitle = terminalRemoteLabel + ' · ' + hostStatusLabel(remoteHostStep) +
    (showCount ? ` (${remoteConnectionCount})` : '')

  const registry = {
    newBookmark: (
      <SideIcon
        key='newBookmark'
        title={e('newBookmark')}
      >
        <PlusCircleOutlined
          className='font22 iblock control-icon'
          onClick={onNewSsh}
        />
      </SideIcon>
    ),
    quickConnect: (
      <Popover
        key='quickConnect'
        content={<QuickConnect inputOnly />}
        trigger='click'
        placement='right'
      >
        <div
          className='control-icon-wrap'
          title={e('quickConnect')}
        >
          <ThunderboltOutlined className='font20 iblock control-icon' />
        </div>
      </Popover>
    ),
    bookmarks: (
      <SideIcon
        key='bookmarks'
        title={e(settingMap.bookmarks)}
        active={bookmarksActive}
      >
        <BookOutlined
          onClick={handleClickBookmark}
          className='font20 iblock control-icon bookmark-sidebar-toggle'
        />
      </SideIcon>
    ),
    remoteHost: (
      <SideIcon key='remoteHost' title={remoteTitle} active={remoteActive}>
        <button
          type='button'
          className='remote-host-button control-icon font20'
          aria-label={remoteTitle}
          data-status={remoteHostStep}
          onClick={() => window.store.openRemoteHost()}
        >
          <Badge
            count={remoteConnectionCount} size='small' showZero={showCount}
            color={remoteConnectionCount ? 'green' : 'blue'}
          >
            <Badge
              dot={waiting || !showCount}
              color={statusColor}
              style={showCount ? { insetInlineEnd: '100%' } : undefined}
            >
              <DesktopOutlined />
            </Badge>
          </Badge>
        </button>
      </SideIcon>
    ),
    terminalThemes: (
      <SideIcon
        key='terminalThemes'
        title={e(settingMap.terminalThemes)}
        active={themeActive}
      >
        <PictureOutlined
          className='font20 iblock pointer control-icon'
          onClick={openTerminalThemes}
        />
      </SideIcon>
    ),
    setting: (
      <SideIcon
        key='setting'
        title={e(settingMap.setting)}
        active={settingActive}
      >
        <SettingOutlined
          className='iblock font20 control-icon'
          onClick={openSetting}
        />
      </SideIcon>
    ),
    settingSync: (
      <SideIcon
        key='settingSync'
        title={e('settingSync')}
        active={syncActive}
      >
        <Badge
          count={isSyncingSetting && <PieChartFilled spin className='font12 color-green' aria-hidden />}
          className='control-icon'
          role='button'
          tabIndex={0}
          aria-label={e('settingSync')}
          aria-busy={isSyncingSetting}
          onClick={openSettingSync}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              openSettingSync()
            }
          }}
        >
          <CloudSyncOutlined className='iblock font20' />
        </Badge>
      </SideIcon>
    ),
    widgets: (
      <SideIcon
        key='widgets'
        title={e('widgets')}
        active={widgetsActive}
      >
        <Badge
          count={widgetInstancesLength}
          size='small'
          offset={[0, 0]}
          color='green'
          overflowCount={99}
        >
          <AppstoreOutlined
            className='iblock font20 control-icon'
            onClick={openWidgetsModal}
          />
        </Badge>
      </SideIcon>
    )
  }

  return ids.map(id => registry[id] || null)
}
