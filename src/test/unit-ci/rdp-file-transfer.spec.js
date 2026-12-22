process.env.NODE_ENV = 'development'

const { before, test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { fsExport } = require('../../app/lib/fs')

let FileTransferManager
let picker

before(async () => {
  global.window = {
    api: { openDialog: opts => picker(opts) },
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
  ;({ FileTransferManager } = await import('../../client/components/rdp/file-transfer.js'))
})

async function setup (t, ready = true) {
  const folder = await fs.mkdtemp(join(tmpdir(), 'rdp-files-'))
  t.after(() => fs.rm(folder, { recursive: true, force: true }))
  window.fs = {
    ...fsExport,
    encodeUint8Array: bytes => Buffer.from(bytes).toString('base64')
  }
  picker = t.mock.fn(async () => [folder])
  const calls = []
  const session = { invokeExtension: ext => calls.push(ext) }
  const manager = new FileTransferManager(() => session, () => {})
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
  await manager.syncClipboard(() => '', true)
  await manager.syncClipboard(() => { throw new Error('clipboard unavailable') }, true)
  assert.deepEqual(formats, [undefined, undefined])
  peer.format_list_response_callback(true)
  assert.equal(manager.uploadFiles(files), true)
  await manager.syncClipboard(() => 'stale text')
  assert.equal(formats.length, 2)
  manager.clear()
  await manager.syncClipboard(() => '/a/path/is/just/text')
  assert.equal(formats.at(-1), '/a/path/is/just/text')
})

test('a late clipboard read cannot overwrite files copied in the meantime', async t => {
  const { manager, peer, session } = await setup(t)
  session.onClipboardPaste = t.mock.fn()
  const pending = manager.syncClipboard(async () => 'stale text')
  peer.files_available_callback([{ name: 'remote' }], 3)
  await pending
  assert.equal(session.onClipboardPaste.mock.callCount(), 0)
  assert.equal(manager.pending, true)
})

test('upload stays staged across retries, out-of-order requests and multiple files', async t => {
  const { manager, peer, calls } = await setup(t)
  const files = [new File(['abcdefgh'], 'a'), new File([], 'b')]
  manager.uploadFiles(files)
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

test('replacing or clearing a file offer revokes old indices and clipboard locks', async t => {
  const { manager, peer, calls } = await setup(t)
  manager.uploadFiles([new File(['abc'], 'a'), new File(['def'], 'b')])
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
  assert.equal(picker.mock.callCount(), 1)
  assert.equal(picker.mock.calls[0].arguments[0].noBrowserTransfer, true)
  assert.ok(requests.every(req => req.clip_data_id === 21 && req.size < contents.length))
  assert.deepEqual(requests.filter(req => req.flags === 1).map(req => req.file_index), [1, 2, 3])
  assert.equal(await fs.readFile(join(folder, 'report.txt'), 'utf8'), 'existing')
  assert.deepEqual(await fs.readFile(join(folder, 'report (1).txt')), contents)
  assert.equal((await fs.stat(join(folder, 'report (2).txt'))).size, 0)
  assert.equal((await fs.stat(join(folder, '.._empty'))).size, 0)
  assert.deepEqual(manager.downloads.map(f => f.status), ['unsupported', 'done', 'done', 'done'])
  assert.equal(manager.pending, false)
})

test('declining the picker or replacing the clipboard during selection never starts a download', async t => {
  const { manager, peer, calls } = await setup(t)
  peer.files_available_callback([{ name: 'old' }], 1)
  picker = async () => undefined
  await manager.downloadFiles()
  assert.equal(manager.pending, true)
  picker = async () => {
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
