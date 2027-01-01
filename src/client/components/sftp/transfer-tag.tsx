import { CloudDownloadOutlined, CloudUploadOutlined, SwapOutlined, WarningOutlined } from '@ant-design/icons'
import type { FileTransfer } from '../../models/transfer'
import type { ReactNode } from 'react'
import './transfer-tag.styl'

const e = window.translate

// Common file and route details for queued and completed transfers.
export default function TransferTag ({ transfer, children }: { transfer: FileTransfer, children?: ReactNode }) {
  const { typeFrom, typeTo, error, host } = transfer
  const source = transfer.fromPathReal || transfer.fromPath
  const target = transfer.toPathReal || transfer.toPath
  const name = target?.split(/[\\/]/).pop() || source?.split(/[\\/]/).pop()
  const direction = e(typeFrom) + ' → ' + e(typeTo)
  const Icon = typeFrom === typeTo ? SwapOutlined : typeFrom === 'local' ? CloudUploadOutlined : CloudDownloadOutlined
  return (
    <>
      <div className='transfer-heading'>
        <Icon className='transfer-direction' title={direction} aria-label={direction} />
        <strong className='elli' title={name}>{name}</strong>
        {host && <span className='transfer-host elli' title={host}>{host}</span>}
        <div className='transfer-actions'>{children}</div>
      </div>
      <div className='transfer-route'>
        <span className='elli' title={source}>{e(typeFrom)} · {source}</span>
        <span>→</span>
        <span className='elli' title={target}>{e(typeTo)} · {target}</span>
      </div>
      {!!error && <div className='transfer-error'><WarningOutlined /> {String(error)}</div>}
    </>
  )
}
