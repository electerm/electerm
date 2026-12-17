import { currentHistory } from '../../store/transfer-history'
import { useTransferPanel } from './transfer-panel'
import { auto } from 'manate/react'
import {
  SwapOutlined
} from '@ant-design/icons'
import {
  Badge,
  Popover
} from 'antd'
import TransferModal from './transfer-modal'
import './transfer.styl'

const e = window.translate

export default auto(function TransferList () {
  const { fileTransfers } = window.store
  // click to toggle: the popover is controlled so the icon opens *and*
  // closes it, and so the modal's own close button can dismiss it. The old
  // hover trigger made the panel vanish the moment the pointer left it,
  // which is unusable now that it holds a table you want to read.
  const len = fileTransfers.length
  const { open, setOpen, styles } = useTransferPanel('sidebar', len, window.store.transferTab)
  if (!open && !len && !currentHistory(window.store).length) {
    return null
  }
  const color = fileTransfers.some(item => item.error) ? 'red' : 'green'
  const bdProps = {
    count: len,
    size: 'small',
    offset: [0, 0],
    color,
    overflowCount: 99
  }
  const popProps = {
    placement: 'right',
    styles,
    arrow: false,
    zIndex: 950,
    color: 'var(--main)',
    destroyOnHidden: true,
    classNames: { root: 'transfer-list-card' },
    content: <TransferModal onClose={() => setOpen(false)} />,
    trigger: 'click',
    open,
    onOpenChange: setOpen
  }
  return (
    <div
      className='control-icon-wrap'
      title={e('fileTransfers')}
    >
      <Popover
        {...popProps}
      >
        <Badge
          {...bdProps}
        >
          <SwapOutlined
            className='iblock font20 control-icon'
          />
        </Badge>
      </Popover>
    </div>
  )
})
