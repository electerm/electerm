import React from 'react'
import {
  FullscreenExitOutlined,
  AppstoreOutlined,
  SwapOutlined,
  DesktopOutlined,
  MoreOutlined,
  DownOutlined
} from '@ant-design/icons'
import { Dropdown } from 'antd'
import './remote-float-control.styl'

const e = window.translate

interface ControlProps {
  isFullScreen?: boolean
  onSendCtrlAltDel?(): void
  onFileTransfer?(): void
  fixedPosition?: boolean
  showExitFullscreen?: boolean
  className?: string
}

type Screens<Id> = {
  screens: readonly { id: Id, name: string }[]
  currentScreen?: Id | null
  onSelectScreen(id: Id): void
} | {
  screens?: undefined
  currentScreen?: undefined
  onSelectScreen?: undefined
}

export default function RemoteFloatControl<Id extends number | string> (props: ControlProps & Screens<Id>) {
  const {
    isFullScreen,
    onSendCtrlAltDel,
    onFileTransfer,
    screens,
    onSelectScreen,
    currentScreen,
    fixedPosition = true,
    showExitFullscreen = true,
    className = ''
  } = props

  if (fixedPosition && !isFullScreen) return null

  function onExitFullScreen () {
    window.store.toggleSessFullscreen(false)
  }

  const items = []

  if (showExitFullscreen && isFullScreen) {
    items.push({
      key: 'exit-fullscreen',
      label: e('togglefullscreen'),
      icon: <FullscreenExitOutlined />,
      onClick: onExitFullScreen
    })
  }

  if (onSendCtrlAltDel) {
    items.push({
      key: 'ctrl-alt-del',
      label: 'Send Ctrl+Alt+Del',
      icon: <AppstoreOutlined />,
      onClick: onSendCtrlAltDel
    })
  }

  if (onFileTransfer) {
    items.push({
      key: 'file-transfer',
      label: e('fileTransfers'),
      icon: <SwapOutlined />,
      onClick: onFileTransfer
    })
  }

  if (screens && screens.length > 0) {
    items.push({
      key: 'screens',
      label: 'Select Screen',
      icon: <DesktopOutlined />,
      children: screens.map(s => ({
        key: s.id,
        label: s.name,
        onClick: () => onSelectScreen(s.id),
        icon: currentScreen === s.id ? <DownOutlined /> : null
      }))
    })
  }

  const containerClassName = (fixedPosition ? 'remote-float-control' : 'remote-float-control-inline') + (className ? ' ' + className : '')
  const buttonClassName = fixedPosition ? 'remote-float-btn' : 'remote-float-btn-inline'
  const iconClassName = fixedPosition ? 'font20' : ''

  return (
    <div className={containerClassName}>
      <Dropdown menu={{ items }} trigger={['click']}>
        <div className={buttonClassName}>
          <MoreOutlined className={iconClassName} />
        </div>
      </Dropdown>
    </div>
  )
}
