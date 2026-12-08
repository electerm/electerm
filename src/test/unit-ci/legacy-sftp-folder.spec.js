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
  const { downloadLegacyFolder } = await impl
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'electerm-legacy-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const dest = path.join(root, 'download')
  // Match the serialized filesystem API available on older web servers.
  const api = {
    ...fs,
    readdirAsync: fs.readdir,
    openCustom: (...args) => fs.open(...args),
    closeCustom: handle => handle.close(),
    async lstatAsync (path) {
      const stat = await fs.lstat(path)
      return { mode: stat.mode, isDirectory: stat.isDirectory(), isSymbolicLink: stat.isSymbolicLink() }
    }
  }
  let entries = [{ name: 'a', type: '-' }]
  const options = {
    fs: api,
    list: async () => entries,
    download: (from, to) => fs.writeFile(to, from),
    uniqueId: () => 'tmp',
    cancelled: () => false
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
