import { memo, useEffect, useState } from 'react'
import { auto } from 'manate/react'
import { Button, Popover } from 'antd'
import { HistoryOutlined, SwapOutlined } from '@ant-design/icons'
import TransferModal from '../sidebar/transfer-modal'
import { transferSpeed } from '../file-transfer/transfer-speed-format'

const e = window.translate

// Sample outside Manate's render tracking so progress events don't re-render
// the footer. This component only exists while a visible footer has tasks.
const Speed = memo(function Speed () {
  const [speed, setSpeed] = useState('')
  useEffect(() => {
    const update = () => setSpeed(transferSpeed(window.store.fileTransfers))
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className='transfer-speed' title={e('speed')}>{speed}</span>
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
        {count > 0 && <Speed />}
      </TransferButton>
      <TransferButton tab='history' label={e('transferHistory')} icon={<HistoryOutlined />} count={historyCount} />
    </div>
  )
})
