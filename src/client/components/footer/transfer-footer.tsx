import { memo, useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { auto } from '@electerm/manate/react'
import { Button, Popover } from 'antd'
import { HistoryOutlined, SwapOutlined } from '@ant-design/icons'
import TransferModal from '../sidebar/transfer-modal'
import { transferSummary } from '../file-transfer/transfer-speed-format'
import type { TransferTab } from '../../models/transfer'
import type { ClientStore } from '../../types/platform'

const e = window.translate

// Sample outside Manate's render tracking so progress events don't re-render
// the footer. This component only exists while a visible footer has tasks.
const TransferStatus = memo(function TransferStatus () {
  const [speed, setSpeed] = useState('')
  const [progress, setProgress] = useState('')
  useEffect(() => {
    const update = () => {
      const sample = transferSummary(window.store.fileTransfers)
      setProgress(sample.progress)
      setSpeed(sample.speed)
    }
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <span className='transfer-progress'>{progress}</span>
      <span className='transfer-speed' title={e('speed')}>{speed}</span>
    </>
  )
})

interface TransferButtonsProps {
  count: number
  historyCount: number
  transferTab: TransferTab
}

function TransferButtons ({ count, historyCount, transferTab }: TransferButtonsProps) {
  const [open, setOpen] = useState(false)

  function renderButton (tab: TransferTab, icon: ReactNode, label: string, total: number, children?: ReactNode) {
    const selected = open && transferTab === tab
    function toggle (event: MouseEvent) {
      // The trigger surrounds both buttons. Switching tabs must keep it open.
      event.stopPropagation()
      if (!selected) window.store.handleTransferTab(tab)
      setOpen(!selected)
    }
    return (
      <Button
        type='text' size='small' icon={icon} title={label}
        aria-label={`${label} ${total}`} aria-expanded={selected}
        onClick={toggle}
      >
        <span className='transfer-label'>{label}</span>
        <b>{total}</b>
        {children}
      </Button>
    )
  }

  return (
    <div className='transfer-footer'>
      <Popover
        placement='top'
        color='var(--main)'
        destroyOnHidden
        classNames={{ root: 'transfer-list-card' }}
        content={<TransferModal showEmpty onClose={() => setOpen(false)} />}
        trigger='click'
        open={open}
        onOpenChange={setOpen}
      >
        <div className='transfer-buttons'>
          {renderButton('transfer', <SwapOutlined />, e('fileTransfers'), count, count > 0 && <TransferStatus />)}
          {renderButton('history', <HistoryOutlined />, e('transferHistory'), historyCount)}
        </div>
      </Popover>
    </div>
  )
}

export default auto(function TransferFooter ({ store }: { store: ClientStore }) {
  const count = store.transferCount
  const historyCount = store.transferHistory.length
  if (!count && !historyCount) return null
  return <TransferButtons count={count} historyCount={historyCount} transferTab={store.transferTab} />
})
