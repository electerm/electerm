import { Tooltip } from 'antd'
import { FolderFilled, FileOutlined, CloudDownloadOutlined, CloudUploadOutlined, SwapOutlined, WarningOutlined } from '@ant-design/icons'
import './transfer-tag.styl'

const e = window.translate

// Common file and route details for queued and completed transfers.
export default function TransferTag ({ transfer, children }) {
  const { typeFrom, typeTo, error, host } = transfer
  const source = transfer.fromPathReal || transfer.fromPath
  const target = transfer.toPathReal || transfer.toPath
  const name = target?.split(/[\\/]/).pop() || source?.split(/[\\/]/).pop()
  const folder = transfer.fromFile?.isDirectory || transfer.isDirectory
  const Kind = folder ? FolderFilled : FileOutlined
  const details = (
    <div className='transfer-paths'>
      <div><b>{e(typeFrom)}</b> · {source}</div>
      <div><b>{e(typeTo)}</b> · {target}</div>
    </div>
  )
  const direction = e(typeFrom) + ' → ' + e(typeTo)
  const Icon = typeFrom === typeTo ? SwapOutlined : typeFrom === 'local' ? CloudUploadOutlined : CloudDownloadOutlined
  return (
    <>
      <div className='transfer-heading'>
        <Icon className='transfer-direction' title={direction} aria-label={direction} />
        <Tooltip title={details} trigger={['hover', 'focus']} styles={{ root: { maxWidth: 'min(680px, 100vw - 32px)' } }}>
          <strong className='elli' tabIndex={0}>
            <Kind aria-label={e(folder ? 'folder' : 'file')} /> {name}
          </strong>
        </Tooltip>
        {host && <span className='transfer-host elli' title={host}>{host}</span>}
        <div className='transfer-actions'>{children}</div>
      </div>
      {error && <div className='transfer-error'><WarningOutlined /> {String(error)}</div>}
    </>
  )
}
