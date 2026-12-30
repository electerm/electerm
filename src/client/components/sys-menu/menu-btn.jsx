/**
 * btns
 */

import { PureComponent } from 'react'
import {
  Popover
} from 'antd'
import {
  CodeOutlined,
  DesktopOutlined,
  PlusSquareOutlined,
  SwitcherOutlined,
  BookOutlined,
  ClockCircleOutlined,
  BarsOutlined,
  AppstoreOutlined,
  InfoCircleOutlined,
  SettingOutlined,
  ToolOutlined,
  MinusOutlined,
  BorderOutlined,
  ReloadOutlined,
  CloudDownloadOutlined,
  RedoOutlined,
  CloseOutlined
} from '@ant-design/icons'
import logoSvg from '@electerm/electerm-resource/res/imgs/electerm.svg?raw'
import { shortcutDescExtend } from '../shortcuts/shortcut-handler.js'
import { terminalRemoteLabel } from '../../common/constants'
import MenuRender from './sys-menu.jsx'

const e = window.translate

class MenuBtn extends PureComponent {
  state = {
    opened: false
  }

  // The popover is controlled so a menu entry can dismiss it: clicking an
  // entry runs the action and leaves the popover open forever otherwise
  // (antd only closes it on trigger/outside clicks).
  setOpened = (opened) => {
    this.setState({ opened })
  }

  closeMenu = () => {
    this.setState({ opened: false })
  }

  renderContext = () => {
    const items = [
      {
        key: 'onNewSsh',
        action: () => window.store.onNewSsh(),
        icon: CodeOutlined,
        text: e('newBookmark'),
        subText: this.getShortcut('app_newBookmark')
      }
    ]
    if (!window.et.isWebApp) {
      items.push({
        key: 'remoteHost',
        action: () => window.store.openRemoteHost(),
        icon: DesktopOutlined,
        text: terminalRemoteLabel
      })
    }
    if (window.store.hasNodePty) {
      items.push({
        key: 'addTab',
        action: () => window.store.addTab(),
        icon: PlusSquareOutlined,
        text: e('newTab'),
        subText: this.getShortcut('app_newTab')
      })
    }
    if (!window.et.isWebApp) {
      items.push({
        key: 'newWindow',
        action: () => window.pre.runGlobalAsync('newWindow'),
        icon: SwitcherOutlined,
        text: e('newWindow')
      })
    }
    items.push(
      {
        key: 'bookmarks',
        icon: BookOutlined,
        text: e('bookmarks'),
        submenu: 'Bookmark'
      },
      {
        key: 'history',
        icon: ClockCircleOutlined,
        text: e('history'),
        submenu: 'History'
      },
      {
        key: 'sessions',
        icon: BarsOutlined,
        text: e('sessions'),
        submenu: 'Tabs'
      },
      {
        key: 'layout',
        icon: AppstoreOutlined,
        text: e('layout'),
        submenu: 'Layout'
      },
      {
        key: 'openAbout',
        action: () => window.store.openAbout(),
        icon: InfoCircleOutlined,
        text: e('about')
      },
      {
        key: 'openSetting',
        action: () => window.store.openSetting(),
        icon: SettingOutlined,
        text: e('settings')
      },
      {
        key: 'openDevTools',
        action: () => window.pre.runGlobalAsync('openDevTools'),
        icon: ToolOutlined,
        text: e('toggledevtools')
      },
      {
        key: 'zoom',
        module: 'Zoom'
      },
      {
        key: 'minimize',
        action: () => window.pre.runGlobalAsync('minimize'),
        icon: MinusOutlined,
        text: e('minimize')
      },
      {
        key: 'maximize',
        action: () => window.pre.runGlobalAsync('maximize'),
        icon: BorderOutlined,
        text: e('maximize')
      },
      {
        key: 'reload',
        action: () => window.location.reload(),
        icon: ReloadOutlined,
        text: e('reload')
      },
      {
        key: 'onCheckUpdate',
        action: () => window.store.onCheckUpdate(),
        icon: CloudDownloadOutlined,
        text: e('checkForUpdate')
      },
      {
        key: 'restart',
        action: () => window.store.restart(),
        icon: RedoOutlined,
        text: e('restart')
      },
      {
        key: 'close',
        action: () => window.store.exit(),
        icon: CloseOutlined,
        text: e('close')
      }
    )
    return this.filterMenus(items)
  }

  // Only show menus listed in window.et.sysMenus, when it is defined,
  // eg: window.et.sysMenus = ['onNewSsh', 'bookmarks', 'openSetting', 'close']
  // available keys: onNewSsh, remoteHost, addTab, newWindow, bookmarks, history, sessions, layout,
  // openAbout, openSetting, openDevTools, zoom, minimize, maximize, reload,
  // onCheckUpdate, restart, close
  filterMenus = (items) => {
    const { sysMenus } = window.et || {}
    if (!Array.isArray(sysMenus)) {
      return items
    }
    return items.filter(d => sysMenus.includes(d.key))
  }

  renderMenu () {
    const { store } = window
    const rprops = {
      items: this.renderContext(),
      tabs: store.getTabs(),
      config: store.config,
      history: store.history,
      onClose: this.closeMenu
    }
    return (
      <MenuRender {...rprops} />
    )
  }

  render () {
    const pops = {
      className: 'menu-control',
      type: 'button',
      'aria-expanded': this.state.opened,
      onMouseDown: evt => evt.preventDefault(),
      title: e('menu')
    }
    const popProps = {
      content: this.renderMenu(),
      open: this.state.opened,
      onOpenChange: this.setOpened,
      placement: 'rightTop',
      arrow: false,
      destroyOnHidden: true,
      classNames: { container: 'system-menu-panel' },
      trigger: ['click']
    }
    return (
      <Popover {...popProps}>
        <button
          {...pops}
        >
          <span
            className='menu-logo'
            dangerouslySetInnerHTML={{ __html: logoSvg }}
          />
        </button>
      </Popover>
    )
  }
}

export default shortcutDescExtend(MenuBtn)
