const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once, EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')

test('a second MCP launch only probes the socket, ordinary CLI launches still forward', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'et-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const app = Object.assign(new EventEmitter(), {
    getName: () => 'et-' + process.pid, getPath: () => dir, setPath () {}
  })
  const original = Module._load
  Module._load = function (name, ...args) {
    if (name === 'electron') return { app }
    if (name === '../common/app-props') return { appPath: dir }
    return original.call(this, name, ...args)
  }
  let single
  try {
    single = require('../../app/lib/single-instance')
  } finally {
    Module._load = original
  }

  const forwarded = []
  const server = single.startSocketServer(data => forwarded.push(data))
  t.after(() => app.emit('will-quit'))
  await once(server, 'listening')
  const options = { batchOp: 'fixture.json' }
  assert.equal(await single.handleSingleInstance({ options: { ...options, mcp: true } }), false)
  assert.deepEqual(forwarded, [])
  assert.equal(await single.handleSingleInstance({ options }), false)
  assert.deepEqual(forwarded, [{ options }])
})
