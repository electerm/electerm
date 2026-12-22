import { currentHistory } from '../../store/transfer-history'
import { useEffect, useReducer } from 'react'
import { auto } from 'manate/react'
import { Button, Popover } from 'antd'
import { HistoryOutlined, SwapOutlined } from '@ant-design/icons'
import { useTransferPanel } from '../sidebar/transfer-panel'
import TransferModal from '../sidebar/transfer-modal'
import { transferSummary } from '../file-transfer/transfer-speed-format'

const e = window.translate

// Observe progress in this small leaf so the panel and footer see the
// same updates. Refresh speed even when a stalled transfer sends no data.
const TransferStatus = auto(function TransferStatus () {
  const [, refresh] = useReducer(value => value + 1, 0)
  useEffect(() => {
    const timer = setInterval(refresh, 1000)
    return () => clearInterval(timer)
  }, [])
  const { speed, progress } = transferSummary(window.store.fileTransfers)
  return (
    <>
      <span className='transfer-progress'>{progress}</span>
      <span className='transfer-speed' title={e('speed')}>{speed}</span>
    </>
  )
})

function TransferButtons ({ count, historyCount, transferTab }) {
  const { open, setOpen, styles } = useTransferPanel('footer', count, transferTab)

  function renderButton (tab, icon, label, total, children) {
    const selected = open && transferTab === tab
    function toggle (event) {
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
        <b className={total ? 'has-items' : ''}>{total}</b>
        {children}
      </Button>
    )
  }

  return (
    <div className='transfer-footer'>
      <Popover
        placement='topLeft'
        arrow={false}
        zIndex={950}
        styles={styles}
        color='var(--main)'
        destroyOnHidden
        classNames={{ root: 'transfer-list-card' }}
        content={<TransferModal onClose={() => setOpen(false)} />}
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

export default auto(function TransferFooter ({ store }) {
  const count = store.transferCount
  const historyCount = currentHistory(window.store).length
  return <TransferButtons count={count} historyCount={historyCount} transferTab={store.transferTab} />
})
