import type { ClientStore } from '../../types/platform'
import { Popover } from 'antd'
import { RightOutlined } from '@ant-design/icons'
import History from './history'
import Bookmark from './boomarks'
import Layout from './layoout-changer'
import Tabs from './tabs'
import Zoom from './zoom'
import './sys-menu.styl'

const submenus = { History, Bookmark, Tabs, Layout }

type MenuRow = {
  key: string
  text: string
  subText?: string
  icon: typeof RightOutlined
  module?: never
} & (
  | { action: () => void, submenu?: never }
  | { submenu: keyof typeof submenus, action?: never }
)

export type MenuEntry = MenuRow | { key: 'zoom', module: 'Zoom' }

interface MenuProps extends Pick<ClientStore, 'history' | 'config' | 'tabs'> {
  items: readonly MenuEntry[]
  onClose: () => void
}

export default function SystemMenu ({ items, onClose, ...props }: MenuProps) {
  return (
    <div className='context-menu-inner'>
      {items.map(item => {
        if (item.module === 'Zoom') {
          return <div key={item.key} className='zoom-item'><Zoom {...props} /></div>
        }
        const { key, icon: Icon, text, subText, action, submenu } = item
        const Submenu = submenu && submenus[submenu]
        const row = (
          <button
            key={key}
            type='button'
            className={Submenu ? 'context-item with-sub-menu' : 'context-item'}
            onClick={action && (() => {
              action()
              onClose()
            })}
          >
            <Icon />
            <span className='elli' title={text}>{text}</span>
            {subText && <span className='context-sub-text'>{subText}</span>}
            {Submenu && <RightOutlined className='submenu-arrow' />}
          </button>
        )
        return Submenu
          ? (
            <Popover
              key={key}
              placement='rightTop'
              trigger={['hover', 'click']}
              arrow={false}
              classNames={{ container: 'system-menu-panel' }}
              content={<Submenu {...props} onClose={onClose} />}
            >
              {row}
            </Popover>
            )
          : row
      })}
    </div>
  )
}
