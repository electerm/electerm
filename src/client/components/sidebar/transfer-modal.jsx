import {
  Tabs
} from 'antd'
import { CloseOutlined } from '@ant-design/icons'
import Transports from './transfer-list-control'
import { createContext, lazy, Suspense, useContext } from 'react'
import { auto } from 'manate/react'

// Reuse Main's queue snapshot for the sidebar badge and open panels.
// The footer buttons only observe counts and don't subscribe to progress.
export const TransferContext = createContext([])

// the history tab is an antd Table (~137 kB minified) that nobody needs before
// they actually open it: keep it out of the startup bundle. Only rendered when
// there is history, and only mounted on the history tab.
const TransportHistory = lazy(() => import('./transfer-history-modal'))

const e = window.translate

export default auto(function TransferModal ({ onClose, showEmpty = false }) {
  const fileTransfers = useContext(TransferContext)
  const { transferHistory, transferTab } = window.store
  const renderTransfer = () => {
    if (!fileTransfers.length) return <div className='pd2 aligncenter'>{e('noData')}</div>
    return (
      <Transports
        fileTransfers={fileTransfers}
      />
    )
  }

  const renderHistory = () => {
    if (!transferHistory.length) return <div className='pd2 aligncenter'>{e('noData')}</div>
    return (
      <Suspense fallback={null}>
        <TransportHistory />
      </Suspense>
    )
  }

  if (!showEmpty && !fileTransfers.length && !transferHistory.length) {
    return null
  }
  const tabs = []
  if (showEmpty || fileTransfers.length) {
    tabs.push({
      title: e('fileTransfers'),
      id: 'transfer',
      render: renderTransfer
    })
  }
  if (showEmpty || transferHistory.length) {
    tabs.push({
      title: e('transferHistory'),
      id: 'history',
      render: renderHistory
    })
  }
  const activeTab = tabs.map(d => d.id).includes(transferTab)
    ? transferTab
    : tabs[0].id
  const items = tabs.map(tab => {
    return {
      key: tab.id,
      label: tab.title,
      children: tab.render()
    }
  })
  return (
    <div
      className='pd1'
    >
      <Tabs
        activeKey={activeTab}
        onChange={window.store.handleTransferTab}
        items={items}
        tabBarExtraContent={{
          right: (
            <span
              className='pointer transfer-modal-close'
              title={e('close')}
              onClick={onClose}
            >
              <CloseOutlined />
            </span>
          )
        }}
      />
    </div>
  )
})
