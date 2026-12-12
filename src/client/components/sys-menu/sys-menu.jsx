import { Popover } from 'antd'
import { RightOutlined } from '@ant-design/icons'
import History from './history'
import Bookmark from './boomarks'
import Layout from './layoout-changer'
import Tabs from './tabs'
import Zoom from './zoom'
import './sys-menu.styl'

const submenus = { History, Bookmark, Tabs, Layout }

export default function SystemMenu ({ items, onClose, ...props }) {
  return (
    <div className='context-menu-inner'>
      {items.map(({ key, icon: Icon, text, subText, action, module, submenu }) => {
        if (module === 'Zoom') {
          return <div key={key} className='zoom-item'><Zoom {...props} /></div>
        }
        const Submenu = submenus[submenu]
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
