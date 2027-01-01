process.env.NODE_ENV = 'development'

const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { fsExport } = require('../../app/lib/fs')

let FileTransferManager

before(async () => {
  global.window = {
    et: { isWin: true },
    localStorage: { getItem: () => '', setItem: () => {} },
    translate: key => key,
    ironRdp: {
      ClipboardData: class {
        addText (type, text) {
          this.text = text
        }
      },
      Extension: class {
        constructor (name, value) {
          this.name = name
          this.value = value
        }
      }
    }
  }
  ;({ FileTransferManager } = await import('../../client/components/rdp/file-transfer.ts'))
})

async function setup (t, ready = true) {
  const folder = await fs.mkdtemp(join(tmpdir(), 'rdp-files-'))
  t.after(() => fs.rm(folder, { recursive: true, force: true }))
  window.fs = {
    ...fsExport,
    encodeUint8Array: bytes => Buffer.from(bytes).toString('base64')
  }
  window.pre = { writeClipboard: t.mock.fn() }
  window.api = { openDialog: t.mock.fn(async () => [folder]) }
  const calls = []
  const session = { invokeExtension: ext => calls.push(ext) }
  const manager = new FileTransferManager(() => session, () => {}, null, () => '')
  t.after(() => manager.cleanup())
  const peer = Object.fromEntries(manager.createExtensions().map(ext => [ext.name, ext.value]))
  if (ready) peer.format_list_response_callback(true)
  const respond = (request, data) => peer.file_contents_response_callback({
    streamId: request.stream_id, isError: !data, data
  })
  return { manager, peer, session, folder, calls, respond }
}

function sizeOf (length) {
  // Deliberately not at byteOffset 0.
  const bytes = Buffer.alloc(10)
  bytes.writeBigUInt64LE(BigInt(length), 2)
  return bytes.subarray(2)
}

test('CLIPRDR gets an initial format list even when local text is absent or unavailable', async t => {
  const { manager, peer, session } = await setup(t, false)
  const formats = []
  session.onClipboardPaste = data => formats.push(data.text)
  const files = [new File(['abc'], 'a')]
  assert.throws(() => manager.uploadFiles(files), /not ready/)
  await manager.syncClipboard(true)
  manager.readText = () => { throw new Error('clipboard unavailable') }
  await manager.syncClipboard(true)
  assert.deepEqual(formats, [undefined, undefined])
  peer.format_list_response_callback(true)
  assert.equal(manager.uploadFiles(files), true)
  manager.readText = () => 'stale text'
  await manager.syncClipboard()
  assert.equal(formats.length, 2)
  manager.clear()
  manager.readText = () => '/a/path/is/just/text'
  await manager.syncClipboard()
  assert.equal(formats.at(-1), '/a/path/is/just/text')
})

test('focus retries a declined initial clipboard handshake, even without text', async t => {
  const { manager, peer, session } = await setup(t, false)
  session.onClipboardPaste = t.mock.fn()
  await manager.syncClipboard()
  assert.equal(session.onClipboardPaste.mock.callCount(), 0)
  await manager.syncClipboard(true)
  peer.format_list_response_callback(false)
  await manager.syncClipboard()
  assert.equal(session.onClipboardPaste.mock.callCount(), 2)
  peer.format_list_response_callback(true)
  assert.equal(manager.uploadFiles([new File(['abc'], 'a')]), true)
})

test('a late clipboard read cannot overwrite files copied in the meantime', async t => {
  const { manager, peer, session } = await setup(t)
  session.onClipboardPaste = t.mock.fn()
  manager.readText = async () => 'stale text'
  const pending = manager.syncClipboard()
  peer.files_available_callback([{ name: 'remote' }], 3)
  await pending
  assert.equal(session.onClipboardPaste.mock.callCount(), 0)
  assert.equal(manager.pending, true)
})

test('new local text replaces an unclaimed remote offer, unchanged text preserves it', async t => {
  const { manager, peer, session } = await setup(t)
  const formats = []
  session.onClipboardPaste = data => formats.push(data.text)
  manager.readText = () => 'previous'
  peer.files_available_callback([{ name: 'remote' }], 3)
  await manager.syncClipboard()
  assert.equal(manager.pending, true)
  manager.readText = () => 'new text'
  await manager.syncClipboard()
  assert.deepEqual(formats, ['new text'])
  assert.equal(manager.pending, false)
})

test('saved download rows never suppress later clipboard text, even when it matches the old snapshot', async t => {
  const { manager, peer, session, respond } = await setup(t)
  const formats = []
  session.onClipboardPaste = data => formats.push(data.text)
  session.invokeExtension = ({ value }) => respond(value, sizeOf(0))
  manager.readText = () => 'original'
  peer.files_available_callback([{ name: 'saved' }], 3)
  await manager.downloadFiles()
  manager.readText = () => 'changed'
  await manager.syncClipboard()
  manager.readText = () => 'original'
  await manager.syncClipboard()
  assert.deepEqual(formats, ['changed', 'original'])
  assert.equal(manager.downloads[0].status, 'done')
})

test('an unanswered file offer expires without enabling Paste or blocking later text', async t => {
  const { manager, peer, session } = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  session.onClipboardPaste = t.mock.fn()
  manager.readText = () => 'previous'
  await manager.syncClipboard()
  manager.uploadFiles([new File(['abc'], 'a')])
  peer.format_list_response_callback(true) // delayed acknowledgment of local text
  assert.equal(manager.uploads[0].status, 'offering')
  t.mock.timers.tick(30000)
  assert.equal(manager.uploads[0].status, 'error')
  assert.equal(manager.pending, false)
  manager.clear()
  assert.throws(() => manager.uploadFiles([new File(['retry'], 'b')]), /reconnect/i)
  manager.readText = () => 'new text'
  await manager.syncClipboard()
  assert.equal(session.onClipboardPaste.mock.callCount(), 2)
  peer.format_list_response_callback(true)
  peer.format_list_response_callback(true)
  assert.equal(manager.uploadFiles([new File(['retry'], 'b')]), true)
})

test('a rejection while file offers overlap invalidates the pending file list in IronRDP', async t => {
  const { manager, peer } = await setup(t)
  manager.uploadFiles([new File(['first'], 'a')])
  manager.uploadFiles([new File(['second'], 'b')])
  peer.format_list_response_callback(false)
  peer.format_list_response_callback(true)
  assert.equal(manager.uploads[0].status, 'error')
  assert.equal(manager.pending, false)
})

test('a late text reply after timeout cannot acknowledge a newer file offer', async t => {
  const { manager, peer, session } = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  session.onClipboardPaste = t.mock.fn()
  manager.readText = () => 'text'
  await manager.syncClipboard()
  t.mock.timers.tick(14000)
  manager.uploadFiles([new File(['abc'], 'a')])
  t.mock.timers.tick(2000)
  peer.format_list_response_callback(true)
  assert.equal(manager.uploads[0].status, 'offering')
  peer.format_list_response_callback(false)
  assert.equal(manager.uploads[0].status, 'error')
})

test('upload stays staged across retries, out-of-order requests and multiple files', async t => {
  const { manager, peer, calls } = await setup(t)
  const files = [new File(['abcdefgh'], 'a'), new File([], 'b')]
  manager.uploadFiles(files)
  peer.format_list_response_callback(true)
  assert.equal(manager.uploads[0].status, 'ready')
  assert.deepEqual({ ...calls.shift() }, {
    name: 'initiate_file_copy',
    value: files.map(({ name, size, lastModified }) => ({ name, size, lastModified }))
  })
  const request = async (index, flags, position = 0, size = 8) => {
    await peer.file_contents_request_callback({ index, flags, position, size, streamId: 7 })
    const { name, value } = calls.shift()
    assert.equal(name, 'submit_file_contents')
    assert.equal(value.stream_id, 7)
    assert.equal(value.is_error, false)
    return Buffer.from(value.data)
  }
  assert.deepEqual(await request(0, 1), sizeOf(8))
  assert.equal(String(await request(0, 2, 4, 4)), 'efgh')
  await request(0, 2, 4, 4)
  assert.equal(manager.uploads[0].bytes, 4)
  assert.equal(manager.uploads[0].status, 'active')
  await request(0, 2, 0, 6)
  assert.equal(manager.uploads[0].status, 'done')
  assert.equal(manager.pending, true)
  assert.deepEqual(await request(1, 1), sizeOf(0))
  assert.equal(manager.pending, false)
})

test('nonlocking reads cannot switch files mid-transfer or read an unacknowledged replacement', async t => {
  const { manager, peer, calls } = await setup(t)
  const stage = () => manager.uploadFiles([new File(['ABCDEFGH'], 'second')])
  const request = position => peer.file_contents_request_callback({
    index: 0, flags: 2, position, size: 4, streamId: 7
  })
  manager.uploadFiles([new File(['abcdefgh'], 'first')])
  peer.format_list_response_callback(true)
  const first = request(0)
  assert.throws(stage, /clear/i)
  await first
  assert.throws(stage, /clear/i)
  await request(4)
  assert.equal(Buffer.from(calls.at(-1).value.data).toString(), 'efgh')
  stage()
  await request(4)
  assert.equal(calls.at(-1).value.is_error, true)
  peer.format_list_response_callback(false)
  assert.equal(manager.uploads[0].status, 'error')
})

test('replacing or clearing a file offer revokes old indices and clipboard locks', async t => {
  const { manager, peer, calls } = await setup(t)
  manager.uploadFiles([new File(['abc'], 'a'), new File(['def'], 'b')])
  peer.format_list_response_callback(true)
  peer.lock_callback(42)
  manager.uploadFiles([new File(['xyz'], 'c')])
  const request = async (index, dataId) => {
    await peer.file_contents_request_callback({ index, dataId, flags: 2, position: 0, size: 3 })
    return calls.at(-1).value.is_error
  }
  assert.equal(await request(1), true)
  assert.equal(await request(0, 42), true)
  peer.format_list_response_callback(false)
  assert.equal(manager.uploads[0].status, 'error')
  assert.equal(manager.pending, false)
  manager.clear()
  assert.equal(await request(0), true)
})

function clipboardData (mime = 'text/plain') {
  return {
    isEmpty: () => false,
    items: () => [{ mimeType: () => mime, value: () => 'updated' }]
  }
}

test('an image-only remote clipboard change retires the previous file offer', async t => {
  const { manager, peer } = await setup(t)
  manager.uploadFiles([new File(['abc'], 'source')])
  peer.format_list_response_callback(true)
  assert.equal(manager.uploading, true)
  manager.remoteClipboardChanged(clipboardData('image/png'))
  assert.equal(manager.pending, false)
  assert.deepEqual(manager.uploads, [])
  assert.equal(window.pre.writeClipboard.mock.callCount(), 0)
})

test('locked upload ranges survive remote copies until unlock, including an in-flight read', async t => {
  const { manager, peer, calls } = await setup(t)
  manager.uploadFiles([new File(['abcdef'], 'source')])
  peer.format_list_response_callback(true)
  peer.lock_callback(0)
  const request = position => peer.file_contents_request_callback({
    index: 0, dataId: 0, flags: 2, position, size: 2, streamId: 1
  })
  const first = request(0)
  manager.remoteClipboardChanged(clipboardData())
  assert.deepEqual(window.pre.writeClipboard.mock.calls[0].arguments, ['updated'])
  await first
  assert.equal(Buffer.from(calls.at(-1).value.data).toString(), 'ab')
  peer.files_available_callback([{ name: 'other' }], 1)
  await request(2)
  assert.equal(Buffer.from(calls.at(-1).value.data).toString(), 'cd')
  assert.equal(manager.downloads[0].name, 'other')
  manager.clear()
  assert.equal(manager.downloads.length, 0)
  await request(2)
  assert.equal(Buffer.from(calls.at(-1).value.data).toString(), 'cd')
  manager.uploadFiles([new File(['123456'], 'new')])
  peer.format_list_response_callback(true)
  await request(4)
  assert.equal(Buffer.from(calls.at(-1).value.data).toString(), 'ef')
  assert.equal(manager.uploads[0].bytes, 0)
  peer.unlock_callback(0)
  await request(4)
  assert.equal(calls.at(-1).value.is_error, true)
})

test('a locked download finishes across clipboard changes and the newest offer is retained', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  peer.files_available_callback([{ name: 'first' }], 0)
  session.invokeExtension = ({ value: req }) => {
    assert.equal(req.clip_data_id, 0)
    if (req.flags === 1) return respond(req, sizeOf(4))
    if (!req.position) manager.remoteClipboardChanged(clipboardData())
    else peer.files_available_callback([{ name: 'second' }], 4)
    respond(req, Buffer.from(req.position ? 'cd' : 'ab'))
  }
  await manager.downloadFiles()
  assert.equal(await fs.readFile(join(folder, 'first'), 'utf8'), 'abcd')
  assert.equal(manager.downloads[0].name, 'second')
  assert.equal(manager.downloads[0].clipDataId, 4)
})

test('one folder selection saves a batch in chunks, preserving existing files and remote indices', async t => {
  const { manager, peer, folder, session, respond } = await setup(t)
  const contents = Buffer.alloc(640000, 123)
  contents.write('last bytes', contents.length - 10)
  await fs.writeFile(join(folder, 'report.txt'), 'existing')
  peer.files_available_callback([
    { name: 'folder', isDirectory: true },
    { name: 'report.txt', size: contents.length },
    { name: 'report.txt', size: 0 },
    { name: '../empty', size: 0 }
  ], 21)
  const requests = []
  session.invokeExtension = ({ value: req }) => {
    requests.push(req)
    const data = req.file_index === 1 ? contents : Buffer.alloc(0)
    const { position, size } = req
    // A peer can satisfy a range request with fewer bytes than requested.
    respond(req, req.flags === 1 ? sizeOf(data.length) : data.subarray(position, position + Math.min(size, 100000)))
  }
  await Promise.all([manager.downloadFiles(), manager.downloadFiles()])
  assert.equal(window.api.openDialog.mock.callCount(), 1)
  assert.equal(window.api.openDialog.mock.calls[0].arguments[0].noBrowserTransfer, true)
  assert.ok(requests.every(req => req.clip_data_id === 21 && req.size < contents.length))
  assert.deepEqual(requests.filter(req => req.flags === 1).map(req => req.file_index), [1, 2, 3])
  assert.equal(await fs.readFile(join(folder, 'report.txt'), 'utf8'), 'existing')
  assert.deepEqual(await fs.readFile(join(folder, 'report (1).txt')), contents)
  assert.equal((await fs.stat(join(folder, 'report (2).txt'))).size, 0)
  assert.equal((await fs.stat(join(folder, '.._empty'))).size, 0)
  assert.deepEqual(manager.downloads.map(f => f.status), ['unsupported', 'done', 'done', 'done'])
  assert.equal(manager.pending, false)
})

test('numbered copies keep their suffix when the original filename fills the component limit', async t => {
  const { manager, peer, session, respond } = await setup(t)
  const name = 'a'.repeat(251) + '.txt'
  const paths = []
  window.fs.publishFile = async (source, path) => {
    paths.push(path)
    if (paths.length === 1) throw new Error('EEXIST')
  }
  peer.files_available_callback([{ name }])
  session.invokeExtension = ({ value }) => respond(value, sizeOf(0))
  await manager.downloadFiles()
  assert.ok(paths[0].endsWith(name))
  assert.ok(paths[1].endsWith('a'.repeat(247) + ' (1).txt'))
})

test('Windows retries retain the copy number and extension after sanitizing', async t => {
  const { manager, peer, session, respond } = await setup(t)
  session.invokeExtension = ({ value }) => respond(value, sizeOf(0))
  for (const [name, first, second] of [
    ['中'.repeat(90) + '.txt', '中'.repeat(83) + '.txt', '中'.repeat(82) + ' (1).txt'],
    ['CON.' + 'x'.repeat(243) + '.txt', '_CON.' + 'x'.repeat(243) + '.txt', '_CON.' + 'x'.repeat(242) + ' (1).txt']
  ]) {
    const paths = []
    window.fs.publishFile = async (source, path) => {
      paths.push(path)
      if (path === paths[0]) throw new Error('EEXIST')
    }
    peer.files_available_callback([{ name }])
    await manager.downloadFiles()
    assert.equal(manager.downloads[0].status, 'done')
    assert.equal(paths.length, 2)
    assert.ok(paths[0].endsWith(first))
    assert.ok(paths[1].endsWith(second))
  }
})

test('declining the picker or replacing the clipboard during selection never starts a download', async t => {
  const { manager, peer, calls } = await setup(t)
  peer.files_available_callback([{ name: 'old' }], 1)
  window.api.openDialog = async () => undefined
  await manager.downloadFiles()
  assert.equal(manager.pending, true)
  window.api.openDialog = async () => {
    peer.files_available_callback([{ name: 'new' }], 2)
    return ['unused']
  }
  await manager.downloadFiles()
  assert.deepEqual(calls, [])
  assert.equal(manager.downloads[0].name, 'new')
  peer.locks_expired_callback([2])
  assert.equal(manager.pending, false)
})

test('a failed file leaves no partial copy and can be retried without saving its siblings again', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  peer.files_available_callback([{ name: 'bad' }, { name: 'good' }])
  session.invokeExtension = ({ value: req }) => {
    if (req.flags === 1) return respond(req, sizeOf(8))
    respond(req, req.file_index ? Buffer.from('12345678') : null)
  }
  await manager.downloadFiles()
  assert.deepEqual(await fs.readdir(folder), ['good'])
  assert.deepEqual(manager.downloads.map(f => f.status), ['error', 'done'])
  session.invokeExtension = ({ value: req }) => respond(req, req.flags === 1 ? sizeOf(8) : Buffer.from('abcdefgh'))
  await manager.downloadFiles()
  assert.equal(await fs.readFile(join(folder, 'bad'), 'utf8'), 'abcdefgh')
  assert.equal((await fs.readdir(folder)).length, 2)
})

test('a file created at the destination during transfer survives cancellation and completion', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  const target = join(folder, 'report.txt')
  for (const cancel of [true, false]) {
    peer.files_available_callback([{ name: 'report.txt' }])
    session.invokeExtension = ({ value: req }) => {
      if (req.flags === 1) return respond(req, sizeOf(2))
      // Simulate a sync client replacing the destination while a range is pending.
      const fsSync = require('node:fs')
      if (fsSync.existsSync(target)) fsSync.renameSync(target, join(folder, 'previous'))
      fsSync.writeFileSync(target, 'other')
      if (cancel) manager.cancelDownload()
      else respond(req, Buffer.from('ok'))
    }
    await manager.downloadFiles()
    assert.equal(await fs.readFile(target, 'utf8'), 'other')
    if (cancel) await fs.unlink(target)
  }
  assert.equal(await fs.readFile(join(folder, 'report (1).txt'), 'utf8'), 'ok')
  assert.deepEqual((await fs.readdir(folder)).sort(), ['report (1).txt', 'report.txt'])
})

test('a filesystem without hard links still publishes exclusively', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  t.mock.method(fs, 'link', async () => {
    throw Object.assign(new Error('unsupported'), { code: 'ENOTSUP' })
  })
  await fs.writeFile(join(folder, 'copy'), 'original')
  peer.files_available_callback([{ name: 'copy' }])
  session.invokeExtension = ({ value }) => respond(value, value.flags === 1 ? sizeOf(2) : Buffer.from('ok'))
  await manager.downloadFiles()
  assert.equal(await fs.readFile(join(folder, 'copy'), 'utf8'), 'original')
  assert.equal(await fs.readFile(join(folder, 'copy (1)'), 'utf8'), 'ok')
})

test('cancelling during publication keeps the committed file and stops the batch', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  peer.files_available_callback([{ name: 'first' }, { name: 'second' }])
  session.invokeExtension = ({ value }) => respond(value, sizeOf(0))
  window.fs.publishFile = async (...args) => {
    manager.cancelDownload()
    await manager.downloadFiles()
    await fsExport.publishFile(...args)
  }
  await manager.downloadFiles()
  assert.equal(window.api.openDialog.mock.callCount(), 1)
  assert.deepEqual(await fs.readdir(folder), ['first'])
  assert.deepEqual(manager.downloads.map(f => f.status), ['done', 'ready'])
})

test('cancel closes the file, removes partial data and ignores late responses during the next download', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  let stale
  peer.files_available_callback([{ name: 'cancelled' }])
  session.invokeExtension = ({ value: req }) => {
    if (req.flags === 1) return respond(req, sizeOf(4))
    if (!req.position) return respond(req, Buffer.from('ab'))
    stale = req
    manager.cancelDownload()
  }
  await manager.downloadFiles()
  assert.deepEqual(await fs.readdir(folder), [])
  assert.equal(manager.downloads[0].status, 'ready')
  peer.files_available_callback([{ name: 'next' }])
  session.invokeExtension = ({ value: req }) => {
    respond(stale, Buffer.from('zz'))
    respond(req, req.flags === 1 ? sizeOf(2) : Buffer.from('ok'))
  }
  await manager.downloadFiles()
  assert.equal(await fs.readFile(join(folder, 'next'), 'utf8'), 'ok')
})

test('downloading one file leaves the other clipboard files available', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  peer.files_available_callback([{ name: 'one' }, { name: 'two' }])
  session.invokeExtension = ({ value: req }) => respond(req, req.flags === 1 ? sizeOf(1) : Buffer.of(req.file_index))
  await manager.downloadFiles(1)
  assert.deepEqual(await fs.readdir(folder), ['two'])
  assert.deepEqual(await fs.readFile(join(folder, 'two')), Buffer.of(1))
  assert.deepEqual(manager.downloads.map(f => f.status), ['ready', 'done'])
  assert.equal(manager.pending, true)
})

test('disconnect during a file request releases the destination and ignores further callbacks', async t => {
  const { manager, folder, session, peer, respond } = await setup(t)
  peer.files_available_callback([{ name: 'partial' }])
  const notify = t.mock.fn()
  manager.onChange = notify
  let lastRequest
  session.invokeExtension = ({ value: req }) => {
    if (req.flags === 1) return respond(req, sizeOf(5))
    lastRequest = req
    manager.cleanup()
  }
  await manager.downloadFiles()
  assert.deepEqual(await fs.readdir(folder), [])
  const updates = notify.mock.callCount()
  respond(lastRequest, Buffer.from('hello'))
  assert.equal(notify.mock.callCount(), updates)
  assert.equal(manager.pending, false)
  assert.equal(manager.uploadFiles([new File(['hello'], 'file')]), false)
})

test('a host without partial file cleanup never starts an RDP download', async t => {
  const { manager, peer, session, respond } = await setup(t)
  delete window.fs.unlink
  window.fs.openCustom = t.mock.fn()
  peer.files_available_callback([{ name: 'file.txt' }])
  session.invokeExtension = ({ value }) => respond(value, sizeOf(0))
  await manager.downloadFiles()
  assert.equal(manager.downloads[0].status, 'error')
  assert.match(manager.downloads[0].error, /does not support RDP file downloads/)
  assert.equal(window.fs.openCustom.mock.callCount(), 0)
})
