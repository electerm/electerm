/**
 * RDP clipboard file transfers. The remote pulls local File ranges on paste.
 * In the other direction, request and write one range at a time.
 */
import safeJoin from '../../common/safe-join.ts'
import sanitizeFilename from '../../common/sanitize-filename.ts'
import uid from '../../common/uid.ts'
import { chooseSaveDirectory } from '../../common/choose-save-folder.ts'
import { errorText } from '../../common/error-text.ts'
import type { ClipboardData, Session } from 'ironrdp-wasm'
import type { FileOperations } from '../../types/filesystem'
import type { ContentsRequest, ContentsResponse, FileCommands, IronRdp, RemoteFile } from '../../types/rdp'

const SIZE = 1
const RANGE = 2
const CHUNK_SIZE = 256 * 1024
const NO_FILE_REPLY = 'The RDP clipboard did not respond. Check file sharing and reconnect before retrying.'

export interface TransferRow {
  name: string
  size: number
  bytes: number
  status: 'offering' | 'ready' | 'active' | 'done' | 'unsupported' | 'error'
  savedPath?: string
  error?: string
}

export interface TransferState {
  uploads: TransferRow[]
  downloads: TransferRow[]
  downloading: boolean
}

interface Upload extends TransferRow {
  file: File
  ranges: { start: number, end: number }[]
}

interface Download extends TransferRow {
  index: number
  clipDataId?: number | null
}

interface DownloadBatch {
  cancelled?: boolean
  locked?: boolean
  next?: { files: readonly RemoteFile[], clipDataId?: number | null }
}

interface PendingRequest {
  id: number
  resolve(data: Uint8Array): void
  reject(error: Error): void
}

type ReadText = () => string | null | Promise<string | null>
type SessionGetter = () => Pick<Session, 'onClipboardPaste' | 'invokeExtension'> | null
type ChangeHandler = (state: TransferState) => void
type FileLogger = ReturnType<typeof createFileLogger>
type DownloadFs = Pick<FileOperations, 'openCustom' | 'writeCustom' | 'closeCustom' | 'publishFile' | 'unlink'>

// Older web hosts advertise a subset of filesystem operations. Check all
// five before creating a partial file, including the cleanup operation.
function supportsDownloads (fs: Partial<FileOperations>): fs is DownloadFs {
  return !!(fs.openCustom && fs.writeCustom && fs.closeCustom && fs.publishFile && fs.unlink)
}

function copyStarted (uploads: Upload[]) {
  return uploads.some(f => f.status === 'active' || f.status === 'done')
}

export function createFileLogger () {
  return (msg: string, type: 'info' | 'warn' | 'error' = 'info') => {
    const timestamp = new Date().toISOString()
    console.log(`[RDP-FILE-TRANSFER][${type}][${timestamp}] ${msg}`)
  }
}

// Windows can retry a range or read ahead. Count each byte only once, even
// if the last range was requested first.
function recordRange (item: Upload, start: number, end: number) {
  const ranges = []
  for (const range of item.ranges) {
    if (range.end < start || range.start > end) {
      ranges.push(range)
    } else {
      start = Math.min(start, range.start)
      end = Math.max(end, range.end)
    }
  }
  ranges.push({ start, end })
  item.ranges = ranges
  item.bytes = ranges.reduce((sum, r) => sum + r.end - r.start, 0)
  item.status = item.bytes === item.size ? 'done' : 'active'
}

// Match safeJoin's UTF-8 budget on every platform so retries keep their suffix.
const encoder = new TextEncoder()
const nameLength = (name: string) => encoder.encode(name).length

function destinationName (name: string, index: number) {
  const suffix = index ? ` (${index})` : ''
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 && nameLength(name.slice(dot) + suffix) < 255 ? name.slice(dot) : ''
  const base = name.slice(0, name.length - ext.length)
  const limit = 255 - nameLength(suffix + ext)
  if (nameLength(base) <= limit) return base + suffix + ext
  let prefix = ''
  let used = 0
  for (const char of base) {
    used += nameLength(char)
    if (used > limit) break
    prefix += char
  }
  return prefix + suffix + ext
}

// Never truncate an existing file, including another file in this batch
// whose name sanitizes to the same local name.
async function publishDownload (fs: DownloadFs, source: string, folder: string, name: string, batch: DownloadBatch) {
  // Include any device-name escape in the budget before adding copy numbers.
  const safeName = sanitizeFilename(name)
  for (let i = 0; ; i++) {
    if (batch.cancelled) return
    const path = safeJoin(folder, destinationName(safeName, i))
    try {
      await fs.publishFile(source, path)
      return path
    } catch (err) {
      if (i >= 100 || !errorText(err).startsWith('EEXIST')) throw err
    }
  }
}

export class FileTransferManager {
  declare getSession: SessionGetter
  declare log: FileLogger
  declare onChange: ChangeHandler | null
  declare readText: ReadText
  declare rdp: IronRdp
  declare uploads: Upload[]
  declare downloads: Download[]
  declare uploadLocks: Map<number, Upload[]>
  declare pendingFormats: number
  declare streamId: number
  declare ready: boolean
  declare retryInitial?: boolean
  declare awaitingLateReply?: boolean
  declare uploadTimer?: ReturnType<typeof setTimeout>
  declare request?: PendingRequest | null
  declare batch?: DownloadBatch | null
  declare textAtCopy?: string | null | Promise<string | null | undefined>

  constructor (getSession: SessionGetter, log: FileLogger, onChange: ChangeHandler | null, readText: ReadText) {
    if (!window.ironRdp) throw new Error('IronRDP is not loaded')
    this.rdp = window.ironRdp
    this.getSession = getSession
    this.log = log
    this.onChange = onChange
    this.readText = readText
    this.uploads = []
    this.downloads = []
    this.uploadLocks = new Map()
    this.pendingFormats = 0
    this.streamId = 0
    this.ready = false
  }

  get uploading () {
    return this.uploads.some(f => ['offering', 'ready', 'active'].includes(f.status))
  }

  get pending () {
    return this.uploading ||
      this.downloads.some(f => f.status === 'ready' || f.status === 'active')
  }

  notify () {
    // Keep the live File handles and range bookkeeping out of React state.
    const row = ({ name, size, bytes, status, savedPath, error }: TransferRow) =>
      ({ name, size, bytes, status, savedPath, error })
    this.onChange?.({
      uploads: this.uploads.map(row),
      downloads: this.downloads.map(row),
      downloading: !!this.batch
    })
  }

  createExtensions () {
    const { Extension } = this.rdp
    return [
      new Extension('files_available_callback', (files: RemoteFile[], id?: number | null) => {
        if (!this.getSession()) return
        // A focus event must not replace this offer with pre-existing text.
        this.textAtCopy = this.localText()
        this.remoteFiles(files, id)
      }),
      new Extension('file_contents_request_callback', (request: ContentsRequest) => this.sendContents(request)),
      new Extension('file_contents_response_callback', (response: ContentsResponse) => {
        if (response.streamId !== this.request?.id) return
        if (response.isError) {
          this.request.reject(new Error('The remote desktop could not read this file. Copy it again and retry.'))
        } else {
          this.request.resolve(response.data)
        }
      }),
      // A locked paste can keep pulling ranges after the clipboard changes.
      new Extension('lock_callback', (id: number) => {
        if (this.uploads.length) this.uploadLocks.set(id, this.uploads)
      }),
      new Extension('unlock_callback', (id: number) => this.uploadLocks.delete(id)),
      new Extension('format_list_response_callback', (ok: boolean) => {
        if (ok) this.ready = true
        this.retryInitial = !this.ready
        if (this.pendingFormats) this.pendingFormats--
        if (!this.pendingFormats) this.awaitingLateReply = false
        // IronRDP drops its current file list on any rejection, even if the
        // rejected format was sent before the latest file offer.
        if (this.uploadTimer && (!ok || !this.pendingFormats)) {
          this.finishOffer(ok ? null : 'The remote desktop declined the file clipboard.')
        }
      }),
      new Extension('locks_expired_callback', (ids: number[]) => {
        if (this.batch?.next?.clipDataId != null && ids.includes(this.batch.next.clipDataId)) {
          this.batch.next = { files: [] }
        }
        if (this.downloads.some(f => f.clipDataId != null && ids.includes(f.clipDataId) && f.status !== 'done')) {
          const next = this.batch?.next
          this.resetTransfers()
          this.remoteFiles(next?.files, next?.clipDataId)
        }
      })
    ]
  }

  invoke<K extends keyof FileCommands> (name: K, value: FileCommands[K]) {
    const session = this.getSession()
    if (!session) throw new Error('RDP session ended')
    session.invokeExtension(new this.rdp.Extension(name, value))
  }

  // FormatListResponse carries no ID. While offering files, text sync is
  // paused, so only the last outstanding response belongs to this offer.
  // A timeout ends the UI wait but its reply still has a place in the count.
  finishOffer (error: string | null) {
    clearTimeout(this.uploadTimer)
    this.uploadTimer = undefined
    for (const file of this.uploads) {
      if (file.status !== 'offering') continue
      file.status = error ? 'error' : 'ready'
      if (error) file.error = error
    }
    this.notify()
  }

  async localText () {
    try {
      return await this.readText()
    } catch (err) {
      this.log(`Local clipboard read failed: ${errorText(err)}`, 'warn')
      return undefined
    }
  }

  async syncClipboard (initial = false) {
    const session = this.getSession()
    const downloads = this.downloads
    // Always answer Monitor Ready, even when there is no local text. The
    // first format list completes CLIPRDR initialization for file copies.
    if (this.retryInitial && !this.pendingFormats) initial = true
    if (!session || (!initial && !this.ready) || this.uploading || this.batch) return
    const [previous, text] = await Promise.all([this.textAtCopy, this.localText()])
    // Focus can return to the canvas while a file is waiting to be pasted.
    if (session !== this.getSession() || downloads !== this.downloads || this.uploading || this.batch || (!text && !initial)) return
    const offered = downloads.some(f => f.status === 'ready' || f.status === 'error')
    if (!initial && offered && (previous === undefined || text === previous)) {
      // If the first read failed, use this one as the baseline so future
      // local changes can still replace the remote offer.
      this.textAtCopy = text
      return
    }
    if (this.uploads.length || downloads.some(f => f.status !== 'done')) this.remoteFiles([])
    const data = new this.rdp.ClipboardData()
    if (text) data.addText('text/plain', text)
    this.pendingFormats++
    try {
      await session.onClipboardPaste(data)
    } catch (err) {
      this.pendingFormats--
      throw err
    }
  }

  uploadFiles (files: readonly File[]) {
    if (!files.length || !this.getSession() || this.batch) return false
    if (!this.ready) {
      throw new Error('The RDP clipboard is not ready. Check that clipboard sharing is enabled and try again.')
    }
    // Without a lock ID, subsequent requests identify files only by index.
    // Do not let a new selection change the meaning of a running copy.
    if (this.awaitingLateReply) throw new Error(NO_FILE_REPLY)
    if (this.uploading && copyStarted(this.uploads)) {
      throw new Error('Wait for the current upload to finish or clear it first.')
    }
    const descriptors = files.map(({ name, size, lastModified }) => ({ name, size, lastModified }))
    const uploads = files.map<Upload>(file => ({
      file,
      name: file.name,
      size: file.size,
      bytes: 0,
      ranges: [],
      status: 'offering'
    }))
    this.invoke('initiate_file_copy', descriptors)
    for (const [id, snapshot] of this.uploadLocks) {
      if (!copyStarted(snapshot)) this.uploadLocks.delete(id)
    }
    this.downloads = []
    this.uploads = uploads
    this.pendingFormats++
    clearTimeout(this.uploadTimer)
    this.uploadTimer = setTimeout(() => {
      this.awaitingLateReply = true
      this.finishOffer(NO_FILE_REPLY)
    }, 15000)
    this.notify()
    return true
  }

  async sendContents ({ index, streamId, flags, position, size, dataId }: ContentsRequest) {
    if (!this.getSession()) return
    const current = () => dataId == null ? this.uploads[index] : this.uploadLocks.get(dataId)?.[index]
    const item = current()
    const submit = (data: Uint8Array, error = false) => this.invoke('submit_file_contents', {
      stream_id: streamId,
      is_error: error,
      data
    })
    try {
      if (!item || item.status === 'error' || item.status === 'offering') {
        return submit(new Uint8Array(), true)
      }
      if (flags === SIZE) {
        const data = new Uint8Array(8)
        new DataView(data.buffer).setBigUint64(0, BigInt(item.size), true)
        submit(data)
        if (!item.size) item.status = 'done'
        else if (item.status === 'ready') item.status = 'active'
      } else if (flags === RANGE) {
        if (item.status === 'ready') item.status = 'active'
        const data = new Uint8Array(await item.file.slice(position, position + size).arrayBuffer())
        if (!this.getSession()) return
        if (current() !== item) return submit(new Uint8Array(), true)
        submit(data)
        recordRange(item, position, position + data.length)
      } else {
        return submit(new Uint8Array(), true)
      }
    } catch (err) {
      this.log(`Failed to send file: ${errorText(err)}`, 'error')
      if (this.getSession()) {
        try {
          submit(new Uint8Array(), true)
        } catch (e) {
          this.log(errorText(e), 'error')
        }
      }
      if (!item || current() !== item) return
      item.status = 'error'
      item.error = errorText(err)
    }
    this.notify()
  }

  remoteClipboardChanged (data: ClipboardData) {
    if (data.isEmpty()) return
    // Any new remote content replaces file offers, including screenshots.
    if (this.uploads.length || this.batch || this.downloads.some(f => f.status !== 'done')) this.remoteFiles([])
    for (const item of data.items()) {
      if (item.mimeType() !== 'text/plain') continue
      const text: unknown = item.value()
      if (typeof text === 'string') window.pre.writeClipboard(text)
    }
  }

  remoteFiles (files: readonly RemoteFile[] = [], clipDataId?: number | null) {
    // A clipboard lock keeps the old file indices valid for this batch.
    // Retain only the newest offer until the active transfer settles.
    if (this.batch?.locked) {
      this.batch.next = { files, clipDataId }
      return
    }
    this.resetTransfers()
    this.downloads = (files || []).map((file, index) => ({
      name: file.name || `file_${index}`,
      size: file.size || 0,
      index,
      clipDataId,
      bytes: 0,
      status: file.isDirectory || file.path ? 'unsupported' : 'ready'
    }))
    this.notify()
  }

  async requestContents (item: Download, flags: typeof SIZE | typeof RANGE, position: number, size: number) {
    const id = ++this.streamId
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        this.request = { id, resolve, reject }
        timer = setTimeout(() => reject(new Error('File request timed out. Copy the file again and retry.')), 30000)
        this.invoke('request_file_contents', {
          stream_id: id,
          file_index: item.index,
          flags,
          position,
          size,
          clip_data_id: item.clipDataId
        })
      })
    } finally {
      clearTimeout(timer)
      if (this.request?.id === id) this.request = null
    }
  }

  async writeContents (fs: DownloadFs, fd: number, item: Download, batch: DownloadBatch) {
    while (!batch.cancelled && item.bytes < item.size) {
      const length = Math.min(CHUNK_SIZE, item.size - item.bytes)
      const chunk = await this.requestContents(item, RANGE, item.bytes, length)
      if (batch.cancelled) return
      if (!chunk.length || chunk.length > length) throw new Error('Invalid file data')
      await fs.writeCustom(fd, window.fs.encodeUint8Array(chunk))
      if (batch.cancelled) return
      item.bytes += chunk.length
      this.notify()
    }
  }

  async downloadFile (folder: string, item: Download, batch: DownloadBatch) {
    const data = await this.requestContents(item, SIZE, 0, 8)
    if (batch.cancelled) return
    if (data.length !== 8) throw new Error('Invalid file size')
    item.size = Number(new DataView(data.buffer, data.byteOffset, 8).getBigUint64(0, true))
    if (!Number.isSafeInteger(item.size)) throw new Error('File is too large')
    const { fs } = window
    if (!supportsDownloads(fs)) throw new Error('This host does not support RDP file downloads')
    const temp = safeJoin(folder, `.electerm-${uid()}.part`)
    const fd = await fs.openCustom(temp, 'wx', 0o600)
    try {
      await this.writeContents(fs, fd, item, batch).finally(() => fs.closeCustom(fd))
      const path = await publishDownload(fs, temp, folder, item.name, batch)
      if (path) {
        item.savedPath = path
        item.status = 'done'
      }
    } finally {
      await fs.unlink(temp).catch((err: unknown) => this.log(`Temporary file cleanup failed: ${errorText(err)}`, 'warn'))
    }
  }

  async downloadFiles (index?: number) {
    if (!this.getSession() || this.batch) return
    const selection = index === undefined ? this.downloads : this.downloads.slice(index, index + 1)
    const files = selection.filter(f => f.status === 'ready' || f.status === 'error')
    if (!files.length) return
    const batch: DownloadBatch = this.batch = {}
    this.notify()
    try {
      const folder = await chooseSaveDirectory({ noBrowserTransfer: true })
      if (!folder) return
      batch.locked = files[0].clipDataId != null
      for (const item of files) {
        if (batch.cancelled) break
        item.bytes = 0
        item.status = 'active'
        this.notify()
        try {
          await this.downloadFile(folder, item, batch)
        } catch (err) {
          if (batch.cancelled) break
          item.status = 'error'
          item.error = errorText(err)
          this.log(`Download failed: ${item.error}`, 'error')
        }
      }
    } finally {
      if (batch === this.batch) {
        for (const item of files) {
          if (item.status === 'active') item.status = 'ready'
        }
        this.batch = null
        if (batch.next?.files?.length) {
          this.remoteFiles(batch.next.files, batch.next.clipDataId)
        } else {
          if (batch.next) this.downloads = this.downloads.filter(f => f.status === 'done')
          this.notify()
        }
      }
    }
  }

  cancelDownload () {
    // Keep the batch busy until in-flight writes and publication settle.
    // An already published file is complete even if cancellation raced it.
    if (this.batch) this.batch.cancelled = true
    this.request?.reject(new Error('Download cancelled'))
  }

  resetTransfers () {
    this.cancelDownload()
    clearTimeout(this.uploadTimer)
    this.uploadTimer = undefined
    this.batch = null
    this.uploads = []
  }

  clear () {
    // The panel can show a new offer while an older locked paste finishes.
    for (const [id, snapshot] of this.uploadLocks) {
      if (snapshot === this.uploads) this.uploadLocks.delete(id)
    }
    this.resetTransfers()
    this.downloads = []
    this.notify()
  }

  cleanup () {
    this.onChange = null
    this.getSession = () => null
    this.uploadLocks.clear()
    this.clear()
  }
}
