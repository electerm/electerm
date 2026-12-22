/**
 * RDP clipboard file transfers. The remote pulls local File ranges on paste.
 * In the other direction, request and write one range at a time.
 */
import safeJoin from '../../common/safe-join.js'
import { chooseSaveDirectory } from '../../common/choose-save-folder.js'

const SIZE = 1
const RANGE = 2
const CHUNK_SIZE = 256 * 1024

export function createFileLogger () {
  return (msg, type = 'info') => {
    const timestamp = new Date().toISOString()
    console.log(`[RDP-FILE-TRANSFER][${type}][${timestamp}] ${msg}`)
  }
}

// Windows can retry a range or read ahead. Count each byte only once, even
// if the last range was requested first.
function recordRange (item, start, end) {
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

// Never truncate an existing file, including another file in this batch
// whose name sanitizes to the same local name.
async function openDestination (folder, name) {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let i = 0; ; i++) {
    const path = safeJoin(folder, i ? `${base} (${i})${ext}` : name)
    try {
      const fd = await window.fs.openCustom(path, 'wx', 0o600)
      return { fd, path }
    } catch (err) {
      if (i >= 100 || !err.message.startsWith('EEXIST')) throw err
    }
  }
}

export class FileTransferManager {
  constructor (getSession, log, onChange) {
    this.getSession = getSession
    this.log = log
    this.onChange = onChange
    this.uploads = []
    this.downloads = []
    this.uploadLocks = new Set()
    this.streamId = 0
    this.ready = false
  }

  get pending () {
    return this.uploads.some(f => f.status === 'ready' || f.status === 'active') ||
      this.downloads.some(f => f.status === 'ready' || f.status === 'active')
  }

  notify () {
    // Keep the live File handles and range bookkeeping out of React state.
    const row = ({ name, size, bytes, status, savedPath, error }) =>
      ({ name, size, bytes, status, savedPath, error })
    this.onChange?.({
      uploads: this.uploads.map(row),
      downloads: this.downloads.map(row),
      downloading: !!this.batch
    })
  }

  createExtensions () {
    const { Extension } = window.ironRdp
    return [
      new Extension('files_available_callback', (files, id) => this.remoteFiles(files, id)),
      new Extension('file_contents_request_callback', request => this.sendContents(request)),
      new Extension('file_contents_response_callback', response => {
        if (response.streamId !== this.request?.id) return
        if (response.isError) {
          this.request.reject(new Error('The remote desktop could not read this file. Copy it again and retry.'))
        } else {
          this.request.resolve(response.data)
        }
      }),
      new Extension('lock_callback', id => this.uploadLocks.add(id)),
      new Extension('unlock_callback', id => this.uploadLocks.delete(id)),
      new Extension('format_list_response_callback', ok => {
        if (ok) {
          this.ready = true
          return
        }
        for (const file of this.uploads) {
          if (file.status === 'ready') {
            file.status = 'error'
            file.error = 'The remote desktop declined the file clipboard.'
          }
        }
        this.notify()
      }),
      new Extension('locks_expired_callback', ids => {
        if (this.downloads.some(f => ids.includes(f.clipDataId) && f.status !== 'done')) {
          this.clear()
        }
      })
    ]
  }

  invoke (name, value) {
    this.getSession().invokeExtension(new window.ironRdp.Extension(name, value))
  }

  async syncClipboard (readText, initial = false) {
    const session = this.getSession()
    // Always answer Monitor Ready, even when there is no local text. The
    // first format list completes CLIPRDR initialization for file copies.
    if (!session || (!initial && !this.ready) || this.pending) return
    let text
    try {
      text = await readText()
    } catch (err) {
      this.log(`Local clipboard read failed: ${err.message}`, 'warn')
    }
    // Focus can return to the canvas while a file is waiting to be pasted.
    if (session !== this.getSession() || this.pending || (!text && !initial)) return
    if (this.uploads.length) this.clear()
    const data = new window.ironRdp.ClipboardData()
    if (text) data.addText('text/plain', text)
    await session.onClipboardPaste(data)
  }

  uploadFiles (files) {
    if (!files.length || !this.getSession() || this.batch) return false
    if (!this.ready) {
      throw new Error('The RDP clipboard is not ready. Check that clipboard sharing is enabled and try again.')
    }
    const descriptors = files.map(({ name, size, lastModified }) => ({ name, size, lastModified }))
    this.invoke('initiate_file_copy', descriptors)
    this.uploadLocks.clear()
    this.downloads = []
    this.uploads = files.map(file => ({
      file,
      name: file.name,
      size: file.size,
      bytes: 0,
      ranges: [],
      status: 'ready'
    }))
    this.notify()
    return true
  }

  async sendContents ({ index, streamId, flags, position, size, dataId }) {
    if (!this.getSession()) return
    const item = this.uploads[index]
    const submit = (data, error = false) => this.invoke('submit_file_contents', {
      stream_id: streamId,
      is_error: error,
      data
    })
    try {
      if (!item || (dataId != null && !this.uploadLocks.has(dataId))) {
        return submit(new Uint8Array(), true)
      }
      if (flags === SIZE) {
        const data = new Uint8Array(8)
        new DataView(data.buffer).setBigUint64(0, BigInt(item.size), true)
        submit(data)
        if (item.size !== 0) return
        item.status = 'done'
      } else if (flags === RANGE) {
        const data = new Uint8Array(await item.file.slice(position, position + size).arrayBuffer())
        if (!this.getSession()) return
        if (this.uploads[index] !== item) return submit(new Uint8Array(), true)
        submit(data)
        recordRange(item, position, position + data.length)
      } else {
        return submit(new Uint8Array(), true)
      }
    } catch (err) {
      this.log(`Failed to send file: ${err.message}`, 'error')
      if (this.getSession()) {
        try {
          submit(new Uint8Array(), true)
        } catch (e) {
          this.log(e.message, 'error')
        }
      }
      if (!item || this.uploads[index] !== item) return
      item.status = 'error'
      item.error = err.message
    }
    this.notify()
  }

  remoteFiles (files, clipDataId) {
    this.stopDownload()
    this.uploads = []
    this.uploadLocks.clear()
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

  async requestContents (item, flags, position, size) {
    const id = ++this.streamId
    let timer
    try {
      return await new Promise((resolve, reject) => {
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

  async writeContents (fd, item, batch) {
    while (batch === this.batch && item.bytes < item.size) {
      const length = Math.min(CHUNK_SIZE, item.size - item.bytes)
      const chunk = await this.requestContents(item, RANGE, item.bytes, length)
      if (batch !== this.batch) return
      if (!chunk.length || chunk.length > length) throw new Error('Invalid file data')
      await window.fs.writeCustom(fd, window.fs.encodeUint8Array(chunk))
      if (batch !== this.batch) return
      item.bytes += chunk.length
      this.notify()
    }
  }

  async downloadFile (folder, item, batch) {
    const data = await this.requestContents(item, SIZE, 0, 8)
    if (batch !== this.batch) return
    if (data.length !== 8) throw new Error('Invalid file size')
    item.size = Number(new DataView(data.buffer, data.byteOffset, 8).getBigUint64(0, true))
    if (!Number.isSafeInteger(item.size)) throw new Error('File is too large')
    const { fd, path } = await openDestination(folder, item.name)
    let saved = false
    try {
      await this.writeContents(fd, item, batch).finally(() => window.fs.closeCustom(fd))
      if (batch === this.batch) {
        saved = true
        item.savedPath = path
        item.status = 'done'
      }
    } finally {
      if (!saved) await window.fs.unlink(path)
    }
  }

  async downloadFiles (index) {
    if (!this.getSession() || this.batch) return
    const selection = index === undefined ? this.downloads : this.downloads.slice(index, index + 1)
    const files = selection.filter(f => f.status === 'ready' || f.status === 'error')
    if (!files.length) return
    const batch = this.batch = {}
    this.notify()
    try {
      const folder = await chooseSaveDirectory({ noBrowserTransfer: true })
      if (!folder) return
      for (const item of files) {
        if (this.batch !== batch) break
        item.bytes = 0
        item.status = 'active'
        this.notify()
        try {
          await this.downloadFile(folder, item, batch)
        } catch (err) {
          if (batch !== this.batch) break
          item.status = 'error'
          item.error = err.message
          this.log(`Download failed: ${err.message}`, 'error')
        }
      }
    } finally {
      if (batch === this.batch) {
        this.batch = null
        this.notify()
      }
    }
  }

  stopDownload () {
    this.batch = null
    this.request?.reject(new Error('Download cancelled'))
  }

  cancelDownload () {
    this.stopDownload()
    for (const item of this.downloads) {
      if (item.status === 'active') item.status = 'ready'
    }
    this.notify()
  }

  clear () {
    this.remoteFiles([])
  }

  cleanup () {
    this.onChange = null
    this.getSession = () => null
    this.clear()
  }
}
