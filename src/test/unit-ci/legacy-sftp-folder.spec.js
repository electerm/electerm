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
      return { mode: stat.mode, isDirectory: stat.isDirectory(), isSymbolicLink: stat.isSymbolicLink() }
    }
  }
  let entries = [{ name: 'a', type: '-' }]
  const options = {
    fs: api,
    list: async () => entries,
    lstat: async () => ({ mode: 0o040755 }),
    download: (from, to) => fs.writeFile(to, from),
    uniqueId: () => 'tmp',
    control: new LegacyFolderTransfer()
  }
  const run = () => downloadLegacyFolder('/r', dest, options)
  await fs.mkdir(dest)
  await fs.writeFile(path.join(dest, 'a'), 'old')
  await run()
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
    list: async () => [{ name: 'a', type: '-' }],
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
