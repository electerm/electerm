import { memo, useEffect, useState } from 'react'
import { auto } from 'manate/react'
import { Button, Popover } from 'antd'
import { HistoryOutlined, SwapOutlined } from '@ant-design/icons'
import TransferModal from '../sidebar/transfer-modal'
import { transferSummary } from '../file-transfer/transfer-speed-format'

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

function TransferButton ({ tab, icon, label, count, children }) {
  const [open, setOpen] = useState(false)
  function toggle (next) {
    if (next) window.store.handleTransferTab(tab)
    setOpen(next)
  }
  return (
    <Popover
      placement='top'
      color='var(--main)'
      destroyOnHidden
      classNames={{ root: 'transfer-list-card' }}
      content={<TransferModal showEmpty onClose={() => setOpen(false)} />}
      trigger='click'
      open={open}
      onOpenChange={toggle}
    >
      <Button
        type='text' size='small' icon={icon} title={label}
        aria-label={`${label} ${count}`} aria-expanded={open}
      >
        <span className='transfer-label'>{label}</span>
        <b>{count}</b>
        {children}
      </Button>
    </Popover>
  )
}

export default auto(function TransferFooter ({ store }) {
  const count = store.transferCount
  const historyCount = store.transferHistory.length
  if (!count && !historyCount) return null

  return (
    <div className='transfer-footer'>
      <TransferButton tab='transfer' label={e('fileTransfers')} icon={<SwapOutlined />} count={count}>
        {count > 0 && <TransferStatus />}
      </TransferButton>
      <TransferButton tab='history' label={e('transferHistory')} icon={<HistoryOutlined />} count={historyCount} />
    </div>
  )
})
