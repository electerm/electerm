import { useRef, type ClipboardEvent, type DragEvent } from 'react'
import { Button } from 'antd'
import {
  CheckCircleOutlined,
  CloseOutlined,
  DownloadOutlined,
  FileOutlined,
  SnippetsOutlined,
  UploadOutlined
} from '@ant-design/icons'
import { filesize } from 'filesize'
import ShowItem from '../common/show-item'
import { isMac } from '../../common/platform'
import type { TransferRow, TransferState } from './file-transfer'

const t = window.translate

type Download = (index?: number) => void

interface FileListProps {
  files: TransferRow[]
  onDownload?: Download
  downloading?: boolean
}

interface PanelProps {
  transfer: TransferState | null
  onFiles(files: globalThis.FileList): void
  onDrop(event: DragEvent | ClipboardEvent): void
  onPasteRemote(): void
  onDownload: Download
  onCancel(): void
  onClear(): void
  onClose(): void
}

function FileList ({ files, onDownload, downloading }: FileListProps) {
  return (
    <div className='rdp-file-list'>
      {files.map((file, index) => {
        const { name, size, status, savedPath, bytes } = file
        const done = status === 'done'
        const unsupported = status === 'unsupported'
        const canDownload = !!onDownload && !unsupported && !done
        return (
          <div key={index} className='rdp-file-row'>
            {done ? <CheckCircleOutlined className='rdp-file-done' /> : <FileOutlined />}
            <span className='rdp-file-name' title={savedPath || name}>
              {savedPath
                ? <ShowItem to={savedPath}>{savedPath.split(/[\\/]/).pop()}</ShowItem>
                : name}
            </span>
            <span className='rdp-file-meta'>
              {unsupported ? 'Folders aren’t supported' : filesize(size)}
            </span>
            {status === 'active' && <progress value={bytes} max={size || 1} aria-label={name} />}
            {done && <span className='rdp-file-meta'>{t(savedPath ? 'saved' : 'finished')}</span>}
            {canDownload && files.length > 1 && (
              <Button
                type='text'
                size='small'
                disabled={downloading}
                aria-label={`${t('download')} ${name}`}
                title={t('download')}
                icon={<DownloadOutlined />}
                onClick={() => onDownload(index)}
              />
            )}
            {status === 'error' && <div className='rdp-file-error' role='alert'>{file.error}</div>}
          </div>
        )
      })}
    </div>
  )
}

export default function FileTransferPanel ({
  transfer, onFiles, onDrop, onPasteRemote, onDownload, onCancel, onClear, onClose
}: PanelProps) {
  const picker = useRef<globalThis.HTMLInputElement>(null)
  const { uploads = [], downloads = [], downloading } = transfer || {}
  const available = downloads.filter(f => f.status === 'ready' || f.status === 'error')
  const pending = uploads.some(f => f.status === 'ready' || f.status === 'active')
  const offering = uploads.some(f => f.status === 'offering')
  const clear = <Button size='small' type='text' onClick={onClear}>{t('clear')}</Button>
  return (
    <section
      aria-label={t('fileTransfers')}
      className='rdp-file-panel'
      tabIndex={-1}
      onDragOver={event => event.preventDefault()}
      onDrop={onDrop}
      onPaste={onDrop}
      onKeyDown={event => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <div className='rdp-file-direction'>
        <div className='rdp-file-heading'>
          <UploadOutlined />
          <strong>{t('local')} → {t('remote')}</strong>
          {uploads.length > 0 && clear}
          {pending && (
            <Button size='small' type='primary' icon={<SnippetsOutlined aria-hidden />} onClick={onPasteRemote}>
              {t('paste')}
            </Button>
          )}
        </div>
        <input
          type='file'
          hidden
          multiple
          ref={picker}
          onChange={event => {
            if (event.target.files) onFiles(event.target.files)
            event.target.value = ''
          }}
        />
        <div className='rdp-file-picker' tabIndex={0}>
          <Button
            type='link'
            size='small'
            autoFocus
            disabled={downloading}
            onClick={() => picker.current?.click()}
          >
            {t('chooseFile')}
          </Button>
          Drop or paste files here ({isMac ? '⌘V' : 'Ctrl+V'})
        </div>
        {offering && (
          <div className='rdp-file-hint' role='status'>Waiting for the remote desktop to accept the files…</div>
        )}
        {pending && (
          <div className='rdp-file-hint' role='status'>
            Open the destination folder on the remote desktop, then paste.
          </div>
        )}
        <FileList files={uploads} />
      </div>
      <div className='rdp-file-direction'>
        <div className='rdp-file-heading'>
          <DownloadOutlined />
          <strong>{t('remote')} → {t('local')}</strong>
          {downloads.length > 0 && !downloading && clear}
          {downloading
            ? <Button size='small' onClick={onCancel}>{t('cancel')}</Button>
            : (
              <Button
                size='small'
                type='primary'
                disabled={!available.length}
                onClick={() => onDownload()}
              >
                {t('downloadToSelectedFolder')}{available.length > 1 ? ` (${available.length})` : ''}
              </Button>
              )}
        </div>
        {downloads.length
          ? <FileList files={downloads} onDownload={onDownload} downloading={downloading} />
          : <div className='rdp-file-hint'>Copy files on the remote desktop to see them here.</div>}
      </div>
      <Button
        type='text'
        size='small'
        aria-label={t('close')}
        icon={<CloseOutlined />}
        onClick={onClose}
      />
    </section>
  )
}
