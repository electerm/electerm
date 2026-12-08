const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')

const impl = import('../../client/components/file-transfer/legacy-sftp-folder.js')

test('only an older server refusing exec on a folder download retries', async () => {
  const { shouldRetryLegacyFolder: retry } = await impl
  const folder = { isDirectory: true }
  const refusal = new Error('Unable to exec')
  assert.ok(retry(refusal, undefined, true, folder))
  assert.ok(!retry(refusal, true, true, folder))
  assert.ok(!retry(refusal, false, false, folder))
  assert.ok(!retry(refusal, false, true, {}))
  assert.ok(!retry(new Error('Connection lost'), false, true, folder))
})

test('the legacy client merges complete files and reports incompatible destinations', async t => {
  const { downloadLegacyFolder, LegacyFolderTransfer } = await impl
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-legacy-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const dest = path.join(root, 'download')
  // Match the serialized filesystem API available on older web servers.
  const api = {
    ...fs,
    readdirAsync: fs.readdir,
    rmrf: path => fs.rm(path, { recursive: true, force: true }),
    async lstatAsync (path) {
      const stat = await fs.lstat(path)
      return { mode: stat.mode, size: stat.size, isDirectory: stat.isDirectory(), isSymbolicLink: stat.isSymbolicLink() }
    }
  }
  let entries = [{ name: 'a', type: '-' }]
  const options = {
    fs: api,
    list: async () => entries,
    lstat: async path => ({ mode: path === '/r' ? 0o040755 : undefined }),
    download: (from, to) => fs.writeFile(to, from),
    uniqueId: () => 'tmp',
    control: new LegacyFolderTransfer()
  }
  const run = () => downloadLegacyFolder('/r', dest, options)
  await fs.mkdir(dest)
  await fs.writeFile(path.join(dest, 'a'), 'old')
  const progress = []
  options.onProgress = bytes => progress.push(bytes)
  assert.equal(await run(), Buffer.byteLength('/r/a'))
  assert.deepEqual(progress, [4])
  assert.equal(await fs.readFile(path.join(dest, 'a'), 'utf8'), '/r/a')
  entries = [{ name: 'a:b', type: '-' }, { name: 'a_b', type: '-' }]
  await assert.rejects(run, /Duplicate destination/)
  assert.deepEqual(await fs.readdir(dest), ['a'])
  entries = [{ name: 'a', type: 'd' }]
  await assert.rejects(run, /not a directory/)
  const target = path.join(root, 'target')
  await fs.mkdir(target)
  await fs.symlink(target, path.join(dest, 'd'), 'junction')
  entries = [{ name: 'd', type: 'd' }]
  await assert.rejects(run, /not a directory/)
  assert.deepEqual(await fs.readdir(target), [])
  await fs.rm(dest, { recursive: true })
  Object.assign(api, { mkdir: async () => { throw new Error('access denied') } })
  entries = []
  await assert.rejects(run, /access denied/)
})

test('validates an ambiguous selected root before creating any local output', async t => {
  const { downloadLegacyFolder, LegacyFolderTransfer } = await impl
  const list = t.mock.fn(async () => [{ name: 'link', type: 'l' }])
  const opts = {
    fs: {},
    list,
    control: new LegacyFolderTransfer(),
    lstat: async path => { assert.equal(path, '/remote/link'); return { mode: 0o120777 } }
  }
  await assert.rejects(downloadLegacyFolder('/remote/link/', '/local', opts), /Source is not a directory/)
  assert.equal(list.mock.callCount(), 0)
  opts.lstat = async () => ({})
  await assert.rejects(downloadLegacyFolder('/remote/link', '/local', opts), /Source is not a directory/)
  assert.deepEqual(list.mock.calls.map(c => c.arguments), [['/remote']])
  opts.lstat = async () => { throw new Error('Permission denied') }
  opts.list = async path => path === '/remote' ? [{ name: 'folder', mode: 0o040755 }] : []
  opts.fs.lstatAsync = async () => ({ isDirectory: true })
  assert.equal(await downloadLegacyFolder('/remote/folder', '/local', opts), 0)
  opts.list = async () => []
  await assert.rejects(downloadLegacyFolder('/remote/folder', '/local', opts), /Permission denied/)
})

test('old JSON filesystem RPC allows case-only merges and rejects two incoming aliases', async () => {
  const { downloadLegacyFolder, LegacyFolderTransfer } = await impl
  const files = new Map([['readme.txt', 'old'], ['another.txt', 'old']])
  let entries = ['readme.txt', 'another.txt']
  let staged
  let copies = 0
  const options = {
    fs: {
      mkdir: async () => {},
      rmrf: async () => {},
      lstatAsync: async path => {
        if (path === '/local') return { isDirectory: true }
        if (files.has(path.slice(7).toLowerCase())) {
          // A host can send two distinct Windows file IDs as the same double.
          return { mode: 0o100644, dev: 1, ino: 2 ** 57 }
        }
      },
      readdirAsync: async () => ['README.txt', 'another.txt'],
      rename: async (tmp, dest) => files.set(dest.slice(7).toLowerCase(), staged)
    },
    control: new LegacyFolderTransfer(),
    list: async () => entries.map(name => ({ name, mode: 0o100644 })),
    lstat: async () => ({ mode: 0o040755 }),
    uniqueId: () => 'tmp',
    download: async path => { staged = path; copies++ }
  }
  const run = () => downloadLegacyFolder('/r', '/local', options)
  await run()
  await run()
  assert.equal(files.get('readme.txt'), '/r/readme.txt')
  assert.equal(copies, 4)
  entries = ['readme.txt', 'README.txt']
  await assert.rejects(run, /Duplicate destination name/)
  assert.equal(copies, 5)
})

test('old listings consult LSTAT for filename-only types and preserve real errors', async () => {
  const { downloadLegacyFolder, LegacyFolderTransfer } = await impl
  const entries = [
    { name: 'document', type: 'd' },
    { name: 'log', type: 'l' },
    { name: 'report', type: '-' }
  ]
  const copied = []
  const options = {
    fs: {
      lstatAsync: async path => path === '/local' ? { isDirectory: true } : undefined,
      mkdir: async () => {},
      rmrf: async () => {},
      rename: async (from, to) => copied.push(to)
    },
    control: new LegacyFolderTransfer(),
    list: async () => entries,
    lstat: async path => {
      if (path === '/r') return { mode: 0o040755 }
      if (path === '/r/report') throw new Error('Operation unsupported')
      return { mode: 0o100644 }
    },
    uniqueId: () => 'tmp',
    download: async (from, to, entry) => {
      assert.equal(entry.mode, from === '/r/report' ? undefined : 0o100644)
    }
  }
  options.fs.lstatAsync = async path => {
    if (path === '/local') return { isDirectory: true }
    if (copied.includes(path)) return { mode: 0o100644, dev: 1, ino: copied.indexOf(path) + 1 }
  }
  const run = () => downloadLegacyFolder('/r', '/local', options)
  await run()
  assert.deepEqual(copied, ['/local/document', '/local/log', '/local/report'])
  options.lstat = async path => {
    if (path === '/r') return { mode: 0o040755 }
    throw new Error('Permission denied')
  }
  await assert.rejects(run, /Permission denied/)
  options.list = async () => [{ name: 'private', type: '-', rights: { user: 'rw', group: '', other: '' } }]
  options.download = async (from, to, entry) => assert.equal(entry.mode, 0o100600)
  await run()
  assert.equal(copied.at(-1), '/local/private')
  options.list = async () => [{ name: 'document', type: 'd', rights: { user: 'ocu', group: 'men', other: 't' } }]
  options.lstat = async path => {
    if (path === '/r') return { mode: 0o040755 }
    throw new Error('Operation unsupported')
  }
  await assert.rejects(run, /Unsupported SFTP file type/)
  options.list = async () => [{ name: 'untyped', type: '-', rights: { user: '', group: '', other: '' } }]
  await assert.rejects(run, /Unsupported SFTP file type/)
  options.list = async () => [{ name: 'sub\\entry', mode: 0o100644 }]
  options.realpath = async path => path.replaceAll('\\', '/')
  await assert.rejects(run, /Invalid SFTP filename/)
})

test('cancel during a legacy metadata lookup releases the transfer and stops further requests', async () => {
  const { downloadLegacyFolder, LegacyFolderTransfer } = await impl
  const control = new LegacyFolderTransfer()
  let started, reply
  const pending = new Promise(resolve => { started = resolve })
  const requests = []
  const transfer = downloadLegacyFolder('/r', '/local', {
    control,
    list: async () => [{ name: 'a' }, { name: 'b' }],
    lstat: path => {
      requests.push(path)
      if (path === '/r') return { mode: 0o040755 }
      started()
      return new Promise(resolve => { reply = resolve })
    }
  })
  await pending
  control.destroy()
  await assert.rejects(transfer, { name: 'AbortError' })
  reply({ mode: 0o100644 })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests, ['/r', '/r/a'])
})

test('a paused retry controls the current file and never starts the next before resume', async t => {
  const { LegacyFolderTransfer } = await impl
  const control = new LegacyFolderTransfer()
  const child = { pause: t.mock.fn(), resume: t.mock.fn(), destroy: t.mock.fn() }
  const tick = () => new Promise(resolve => setImmediate(resolve))
  control.pause()
  let callbacks
  const first = control.copy(args => {
    callbacks = args
    return Promise.resolve(child)
  })
  await tick()
  assert.equal(callbacks, undefined)
  control.resume()
  await tick()
  control.pause()
  assert.equal(child.pause.mock.callCount(), 1)
  callbacks.onEnd()
  await first
  const next = t.mock.fn(async () => child)
  const second = control.copy(next)
  await tick()
  assert.equal(next.mock.callCount(), 0)
  control.resume()
  await tick()
  control.pause()
  control.resume()
  assert.equal(child.resume.mock.callCount(), 1)
  control.destroy()
  await assert.rejects(second, { name: 'AbortError' })
  assert.equal(child.destroy.mock.callCount(), 2)
})

test('cancel settles a stalled child and cleans staging even when the handle arrives late', async t => {
  const { downloadLegacyFolder, LegacyFolderTransfer } = await impl
  const control = new LegacyFolderTransfer()
  const child = { destroy: t.mock.fn() }
  let closed = 0
  let opened, deliver
  const started = new Promise(resolve => { opened = resolve })
  const run = downloadLegacyFolder('/r', '/local', {
    fs: {
      lstatAsync: async p => p === '/local' ? { isDirectory: true } : undefined,
      readdirAsync: async () => [],
      mkdir: async () => {},
      rmrf: async p => {
        assert.match(p, /\.electerm-tmp$/)
        if (!closed++) throw new Error('EBUSY: still open')
      }
    },
    uniqueId: () => 'tmp',
    list: async () => [{ name: 'a', mode: 0o100644 }],
    lstat: async () => ({ mode: 0o040755 }),
    download: () => control.copy(() => new Promise(resolve => { deliver = resolve; opened() })),
    control
  })
  await started
  control.destroy()
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(closed, 2)
  deliver(child)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(child.destroy.mock.callCount(), 1)
})
