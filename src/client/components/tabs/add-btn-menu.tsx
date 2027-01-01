/**
 * Add button menu component
 */

import { useLayoutEffect, useState, type Ref, type UIEventHandler } from 'react'
import { Tabs } from 'antd'
import {
  CodeFilled,
  RightSquareFilled,
  RobotOutlined
} from '@ant-design/icons'
import BookmarksList from '../sidebar/bookmark-select'
import History from '../sidebar/history'
import { PanelDragHandle } from '../common/drag-handle'
import QuickConnect from './quick-connect'
import { isAIDisabled } from '../../common/ai-feature'
import generate from '../../common/uid'
import { registerWidgetPanel } from '../../common/widget-tab-events'

const e = window.translate

export interface MenuPlacement {
  menuPosition: 'left' | 'right'
  menuTop: number
  menuAnchor: number
}

interface Props extends MenuPlacement {
  menuRef: Ref<globalThis.HTMLDivElement>
  onMenuScroll: UIEventHandler<globalThis.HTMLDivElement>
  onClose: () => void
  onTabAdd: () => void
  batch: number
  addPanelWidth: number
  setAddPanelWidth: (width: number) => void
}

export default function AddBtnMenu ({
  menuRef,
  menuPosition,
  menuTop,
  menuAnchor,
  onMenuScroll,
  onClose,
  onTabAdd,
  batch,
  addPanelWidth,
  setAddPanelWidth
}: Props) {
  const { onNewSsh, onNewSshAI } = window.store
  const [activeTab, setActiveTab] = useState('bookmarks')
  const [panel] = useState(() => ({ type: 'addTabMenu', id: generate() }))
  useLayoutEffect(() => registerWidgetPanel(panel.id, onClose), [panel, onClose])
  const cls = 'pd2x pd1y context-item pointer'
  const addTabBtn = window.store.hasNodePty
    ? (
      <div
        className={cls}
        onClick={onTabAdd}
      >
        <RightSquareFilled /> {e('newTab')}
      </div>
      )
    : null

  const reverse = menuPosition === 'left'
  // Keep the moving edge reachable, including when a saved width comes
  // from a larger window or the window shrinks while the menu is open.
  const viewport = window.innerWidth
  const min = Math.min(300, viewport)
  const anchor = reverse
    ? Math.max(min, Math.min(menuAnchor, viewport))
    : Math.max(0, Math.min(menuAnchor, viewport - min))
  const max = Math.min(600, Math.floor(reverse ? anchor : viewport - anchor))
  const width = Math.min(max, Math.max(min, addPanelWidth || min))

  const tabItems = [
    {
      key: 'bookmarks',
      label: e('bookmarks')
    },
    {
      key: 'history',
      label: e('history')
    }
  ]

  let listContent
  if (activeTab === 'bookmarks') {
    listContent = <BookmarksList store={window.store} from='addTabMenu' panel={panel} autoFocus />
  } else {
    listContent = <History store={window.store} />
  }

  return (
    <div
      ref={menuRef}
      className={`add-menu-wrap add-menu-${menuPosition}`}
      style={{
        maxHeight: window.innerHeight - menuTop - 50,
        top: menuTop,
        left: reverse ? anchor - width : anchor,
        width
      }}
      onScroll={onMenuScroll}
    >
      <PanelDragHandle
        min={min}
        max={max}
        value={width}
        getSavedValue={() => addPanelWidth}
        reverse={reverse}
        onResize={setAddPanelWidth}
      />
      <div className='add-menu-header'>
        <div
          className={cls}
          onClick={() => {
            onClose()
            onNewSsh()
          }}
        >
          <CodeFilled /> {e('newBookmark')}
        </div>
        {addTabBtn}
        {!isAIDisabled() && (
          <div
            className={cls}
            onClick={onNewSshAI}
          >
            <RobotOutlined /> {e('createBookmarkByAI')}
          </div>
        )}
        <QuickConnect batch={batch} inputOnly />
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
        />
      </div>
      <div className='add-menu-list'>
        {listContent}
      </div>
    </div>
  )
}
