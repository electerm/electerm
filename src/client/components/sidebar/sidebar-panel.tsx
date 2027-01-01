/**
 * bookmark select
 */

import { memo, useState, lazy } from 'react'
import type { ClientStore } from '../../types/platform'
import BookmarkWrap from './bookmark'
import History from './history'
import { Dropdown, Tabs, Tooltip } from 'antd'
import LazyBoundary, { PanelSuspense } from '../common/lazy-boundary'
import {
  ArrowsAltOutlined,
  CloseOutlined,
  EditOutlined,
  MoreOutlined,
  PlusCircleOutlined,
  ShrinkOutlined,
  PushpinOutlined,
  SelectOutlined
} from '@ant-design/icons'

// the bookmark picker pulls antd Tree/Select and the group-tree formatters; it
// is only reachable from the "select bookmarks" control, so keep it out of the
// startup bundle and mount it on first open.
const MultiSelectModal = lazy(() => import('../common/multi-select-modal'))

const e = window.translate

export type SidebarPanelProps = Pick<ClientStore, 'sidebarPanelTab' | 'pinned' | 'isMobile'>

export default memo(function SidebarPanel (props: SidebarPanelProps) {
  const { sidebarPanelTab, pinned, isMobile } = props
  const { store } = window
  const [openSelectModal, setOpenSelectModal] = useState(false)
  const prps = {
    className: 'font16 mg1x mg2l pointer iblock control-icon'
  }
  const prps1 = {
    className: prps.className + (pinned ? ' pinned' : '')
  }
  const tabsProps = {
    activeKey: sidebarPanelTab,
    onChange: store.handleSidebarPanelTab,
    items: [
      {
        key: 'bookmarks',
        label: e('bookmarks'),
        children: null
      },
      {
        key: 'history',
        label: e('history'),
        children: null
      }
    ]
  }
  const pop1 = {
    ...prps,
    onClick: store.onNewSsh
  }

  function renderBookmarkMenu () {
    if (sidebarPanelTab !== 'bookmarks') {
      return null
    }
    const items = [
      {
        key: 'expand',
        label: e('expandAll'),
        icon: <ArrowsAltOutlined />,
        onClick: store.expandBookmarks
      },
      {
        key: 'collapse',
        label: e('collapseAll'),
        icon: <ShrinkOutlined />,
        onClick: store.collapseBookmarks
      },
      {
        key: 'multi',
        label: `${e('open')} ${e('bookmarks')}`,
        icon: <SelectOutlined />,
        onClick: () => setOpenSelectModal(true)
      }
    ]
    return (
      <Dropdown menu={{ items }} trigger={['click']}>
        <MoreOutlined {...prps} />
      </Dropdown>
    )
  }
  // No pin control on mobile: the panel spans the viewport there, so there is
  // nothing to dock it beside, and the control row is tight enough that the
  // pin would crowd the icons it shares it with.
  function renderPinIcon () {
    if (isMobile) {
      return null
    }
    return (
      <Tooltip title={e('pin')}>
        <PushpinOutlined
          {...prps1}
          onClick={store.handlePin}
        />
      </Tooltip>
    )
  }
  return (
    <div
      className='sidebar-panel bookmarks-panel animate-fast'
    >
      <div className='sidebar-pin-top'>
        <div className='pd1y pd2t pd2x sidebar-panel-control'>
          <Tooltip title={e('newBookmark')}>
            <PlusCircleOutlined
              {...pop1}
            />
          </Tooltip>
          <Tooltip title={`${e('edit')} ${e('bookmarks')}`}>
            <EditOutlined
              {...pop1}
            />
          </Tooltip>
          {
            renderBookmarkMenu()
          }
          {
            renderPinIcon()
          }
          <CloseOutlined
            {...prps}
            onClick={store.handleCloseSidebar}
          />
        </div>
        <div className='pd1y pd2x'>
          <Tabs {...tabsProps} />
        </div>
      </div>
      {
        sidebarPanelTab === 'bookmarks'
          ? <BookmarkWrap {...props} />
          : <History store={store} />
      }
      {openSelectModal && (
        <LazyBoundary>
          <PanelSuspense>
            <MultiSelectModal
              open
              onClose={() => setOpenSelectModal(false)}
            />
          </PanelSuspense>
        </LazyBoundary>
      )}
    </div>
  )
})
