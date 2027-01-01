/**
 * transporter UI component
 */

import Transport from './transfer'
import type { FileTransfer } from '../../models/transfer'
import type { StoreConfig } from '../../types/platform'

export interface TransportsProps {
  fileTransfers: readonly FileTransfer[]
  config: Pick<StoreConfig, 'disableTransferHistory'>
}

export default function TransportsUI (props: TransportsProps) {
  const { fileTransfers } = props
  if (!fileTransfers.length) {
    return null
  }
  return fileTransfers.map((t, i) => {
    const { id } = t
    const trProps = {
      transfer: t,
      index: i,
      inited: t.inited,
      pausing: t.pausing,
      config: props.config
    }
    return (
      <Transport
        {...trProps}
        key={id}
      />
    )
  })
}
