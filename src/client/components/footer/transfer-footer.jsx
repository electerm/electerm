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

function TransferButton ({ tab, icon, label, count, children, openTab, setOpenTab }) {
  const open = openTab === tab
  function toggle (next) {
    if (next) window.store.handleTransferTab(tab)
    setOpenTab(next ? tab : null)
  }
  return (
    <Popover
      placement='top'
      color='var(--main)'
      destroyOnHidden
      classNames={{ root: 'transfer-list-card' }}
      content={<TransferModal showEmpty onClose={() => toggle(false)} />}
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

function TransferButtons ({ count, historyCount }) {
  // Keyboard activation doesn't fire the outside pointer event that normally
  // dismisses the other popover. Only one trigger can own the panel.
  const [openTab, setOpenTab] = useState(null)
  const controls = { openTab, setOpenTab }
  return (
    <div className='transfer-footer'>
      <TransferButton {...controls} tab='transfer' label={e('fileTransfers')} icon={<SwapOutlined />} count={count}>
        {count > 0 && <TransferStatus />}
      </TransferButton>
      <TransferButton {...controls} tab='history' label={e('transferHistory')} icon={<HistoryOutlined />} count={historyCount} />
    </div>
  )
}

export default auto(function TransferFooter ({ store }) {
  const count = store.transferCount
  const historyCount = store.transferHistory.length
  if (!count && !historyCount) return null
  return <TransferButtons count={count} historyCount={historyCount} />
})
