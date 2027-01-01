import { Button, Empty, Tabs } from 'antd'
import { CloseOutlined, HistoryOutlined, SwapOutlined } from '@ant-design/icons'
import { createContext, lazy, useContext } from 'react'
import { PanelSuspense } from '../common/lazy-boundary'
import { auto } from '@electerm/manate/react'
import type { FileTransfer } from '../../models/transfer'
import Transports from './transfer-list-control'

// Reuse Main's queue snapshot for the sidebar badge and open panels.
// The footer buttons only observe counts and don't subscribe to progress.
export const TransferContext = createContext<readonly FileTransfer[]>([])
const TransportHistory = lazy(() => import('./transfer-history-modal'))
const e = window.translate

interface Props {
  onClose: () => void
  showEmpty?: boolean
}

export default auto(function TransferModal ({ onClose, showEmpty = false }: Props) {
  const fileTransfers = useContext(TransferContext)
  const { transferHistory, transferTab, handleTransferTab } = window.store
  const empty = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
  const items = []
  if (showEmpty || fileTransfers.length) {
    items.push({
      key: 'transfer',
      icon: <SwapOutlined />,
      label: e('fileTransfers'),
      children: fileTransfers.length ? <Transports fileTransfers={fileTransfers} /> : empty
    })
  }
  if (showEmpty || transferHistory.length) {
    items.push({
      key: 'history',
      icon: <HistoryOutlined />,
      label: e('transferHistory'),
      children: transferHistory.length
        ? <PanelSuspense><TransportHistory /></PanelSuspense>
        : empty
    })
  }
  if (!items.length) return null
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
      activeKey={items.some(item => item.key === transferTab) ? transferTab : items[0].key}
      onChange={key => {
        if (key === 'transfer' || key === 'history') handleTransferTab(key)
      }}
      items={items}
      tabBarExtraContent={{ right: close }}
    />
  )
})
