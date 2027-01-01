import type { ComponentProps } from 'react'
import { BookOutlined } from '@ant-design/icons'
import type { Dictionary } from '../../client/types/ipc'
import type MenuButton from '../../client/components/sys-menu/menu-btn'
import SystemMenu, { type MenuEntry } from '../../client/components/sys-menu/sys-menu'

const { store } = window
const config = store.config
const button: ComponentProps<typeof MenuButton> = { store, config }
button.config.zoom?.toFixed()
const entry = { key: 'bookmarks', icon: BookOutlined, text: 'Bookmarks' }
const items: MenuEntry[] = [
  { ...entry, submenu: 'Bookmark' },
  { key: 'zoom', module: 'Zoom' },
  { ...entry, action: () => store.openSetting() }
]

SystemMenu({ items, tabs: store.getTabs(), history: store.history, config, onClose () {} })
// @ts-expect-error A row must open a submenu or invoke an action.
items.push(entry)
// @ts-expect-error Submenus must match registered components.
items.push({ ...entry, submenu: 'Missing' })
// @ts-expect-error A submenu cannot also dismiss itself with a click action.
items.push({ ...entry, submenu: 'Layout', action: () => store.openSetting() })
window.pre.runGlobalAsync('getEnv') satisfies Promise<Dictionary>
// @ts-expect-error A single environment lookup does not return the whole list.
window.pre.runGlobalAsync('getEnv', 'HOME') satisfies Promise<Dictionary>
