const { test } = require('node:test')
const assert = require('node:assert/strict')

async function fixture (t, accept = true) {
  const { default: Handler } = await import('../../client/components/file-transfer/remote2remote-handler.ts')
  const jobs = []
  const removed = []
  const done = []
  global.window = {
    pre: { tempDir: '/tmp' },
    fs: { rmrf: async path => removed.push(path) },
    // No transfer history is available.
    store: { addTransferList: batch => accept && jobs.push(...batch) }
  }
  t.after(() => { delete global.window })
  const handler = new Handler({
    fromFile: { type: 'remote', path: '/src', name: 'a:b.txt' },
    toPath: '/dst/a_b.txt',
    sourceTabId: 'source',
    sourceRoute: 'first',
    targetRoute: 'second',
    targetTabId: 'destination',
    onDone: id => done.push(id)
  })
  handler.start()
  return { handler, jobs, removed, done }
}

test('a remote copy refused during handoff leaves no pending handler', async t => {
  const { handler, jobs, done } = await fixture(t, false)
  assert.deepEqual(jobs, [])
  assert.deepEqual(done, [handler.id])
})

test('remote copies advance without transfer history and release the temporary file once', async t => {
  const { handler, jobs, removed, done } = await fixture(t)
  const [download] = jobs
  assert.equal(download.tabId, 'source')
  assert.equal(download.fileRoute, 'first')
  assert.equal(download.targetTabId, 'destination')
  assert.equal(download.fromPath, '/src/a:b.txt')
  handler.onStepEnd(download.id, true)
  handler.onStepEnd(download.id, false) // completed queue row unmounted
  assert.equal(jobs.length, 2)
  assert.deepEqual(removed, [])
  const upload = jobs[1]
  assert.equal(upload.tabId, 'destination')
  assert.equal(upload.fileRoute, 'second')
  assert.equal(upload.fromPath, download.toPath)
  assert.equal(upload.toPath, '/dst/a_b.txt')
  await handler.onStepEnd(upload.id, true)
  await handler.onStepEnd(upload.id, false)
  assert.deepEqual(removed, [download.toPath])
  assert.deepEqual(done, [handler.id])
})

test('a canceled or failed first stage never starts an upload', async t => {
  const { handler, jobs, removed } = await fixture(t)
  const [download] = jobs
  await handler.onStepEnd(download.id, false)
  handler.onStepEnd(download.id, true)
  assert.equal(jobs.length, 1)
  assert.deepEqual(removed, [download.toPath])
})

test('a canceled upload also releases its staging file', async t => {
  const { handler, jobs, removed } = await fixture(t)
  handler.onStepEnd(jobs[0].id, true)
  await handler.onStepEnd(jobs[1].id, false)
  assert.deepEqual(removed, [jobs[0].toPath])
})
