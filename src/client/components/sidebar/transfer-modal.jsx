import { useUploadResults } from './transfer-panel'
import { currentHistory } from '../../store/transfer-history'
import { Button, Empty, Tabs } from 'antd'
import { CloseOutlined, HistoryOutlined, SwapOutlined } from '@ant-design/icons'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { auto } from 'manate/react'
import TransferOptions, { TransferResize } from './transfer-options'
import Transports from './transfer-list-control'

const TransportHistory = lazy(() => import('./transfer-history-modal'))
const e = window.translate

export default auto(function TransferModal ({ onClose }) {
  // Read the same live queue as the footer, including when this popover
  // mounts mid-transfer. Track item changes here for the plain row components.
  const fileTransfers = window.store.fileTransfers.map(task => ({ ...task }))
  const { activeTabId, transferSessions } = window.store
  const results = useUploadResults().filter(item =>
    item.tabId === activeTabId && item.transferSession === transferSessions[activeTabId] &&
    !fileTransfers.some(task => task.id === item.id)
  )
  const transferHistory = currentHistory(window.store)
  const { transferTab, handleTransferTab } = window.store
  const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
  const previousHistory = useRef(transferHistory.length)
  useEffect(() => {
    if (previousHistory.current && !transferHistory.length && !fileTransfers.length && transferTab === 'history') onClose()
    previousHistory.current = transferHistory.length
  }, [fileTransfers.length, transferHistory.length, transferTab, onClose])
  const empty = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={zh ? '暂无传输任务' : 'No transfers in progress'} />
  const items = [
    {
      key: 'transfer',
      icon: <SwapOutlined />,
      label: <>{e('fileTransfers')} <b>{fileTransfers.length}</b></>,
      children: fileTransfers.length || results.length
        ? <Transports fileTransfers={fileTransfers} results={results} zh={zh} />
        : empty
    },
    {
      key: 'history',
      icon: <HistoryOutlined />,
      label: <>{e('transferHistory')} <b>{transferHistory.length}</b></>,
      children: transferHistory.length
        ? <Suspense fallback={null}><TransportHistory key={window.store.transferSessions[window.store.activeTabId] || window.store.activeTabId} /></Suspense>
        : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
    }
  ]
  const close = (
    <Button
      className='transfer-modal-close' type='text' size='small'
      title={e('close')} aria-label={e('close')}
      icon={<CloseOutlined />} onClick={onClose}
    />
  )
  return (
    <Tabs
      className='transfer-panel'
      size='small'
      activeKey={transferTab}
      onChange={handleTransferTab}
      items={items}
      tabBarExtraContent={{
        right: (
          <div className='transfer-window-actions'>
            <TransferOptions zh={zh} />
            {close}
            <TransferResize zh={zh} />
          </div>
        )
      }}
    />
  )
})
