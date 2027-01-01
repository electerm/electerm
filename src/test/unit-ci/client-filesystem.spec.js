const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { registerHooks } = require('node:module')
const { runInNewContext } = require('node:vm')
const { setImmediate } = require('node:timers/promises')

// Read the actual preload list without starting Electron or loading native modules.
const ipc = {}
runInNewContext(readFileSync(require.resolve('../../app/lib/ipc-sync'), 'utf8'), {
  module: ipc, require: () => ({}), process: { versions: {} }
})
const { fsFunctions } = ipc.exports.getConstants()
afterEach(() => { delete global.window })

let renderer = 0
async function load (request, pre = { fsFunctions }, et = {}) {
  global.window = { request, pre, et }
  const hook = registerHooks({
    resolve (name, context, next) {
      if (name === './fetch-from-server') {
        return { shortCircuit: true, url: 'data:text/javascript,export default message => window.request(message)' }
      }
      return next(name, context)
    }
  })
  try {
    const { default: fs } = await import(`../../client/common/fs.ts?renderer=${renderer++}`)
    assert.equal(fs, window.fs)
    return fs
  } finally {
    hook.deregister()
  }
}

test('filesystem matches the desktop list and forwards detached promise calls intact', async t => {
  const reply = Promise.resolve(true)
  const send = t.mock.fn(() => reply)
  const fs = await load(send)
  const helpers = ['stat', 'open', 'read', 'write', 'close', 'encodeUint8Array', 'decodeBase64String']
  assert.deepEqual(new Set(Object.keys(fs)), new Set([...fsFunctions, ...helpers]))
  for (const func of new Set(fsFunctions)) {
    const detached = fs[func]
    const args = ['/path', 0, undefined]
    assert.equal(detached(...args), reply, func)
    assert.deepEqual(send.mock.calls.at(-1).arguments, [{ action: 'fs', func, args }])
  }
})

test('older web hosts can omit bulk directory reads and preload capabilities take precedence', async () => {
  const et = { fsFunctions: ['readdirAsync', 'unknown'] }
  const web = await load(async () => ['a'], {}, et)
  assert.equal(web.readdirStatAsync, undefined)
  assert.equal(web.unknown, undefined)
  assert.deepEqual(await web.readdirAsync('/'), ['a'])
  const desktop = await load(async () => true, { fsFunctions: ['writeFile'] }, et)
  assert.equal(desktop.readdirAsync, undefined)
  assert.equal(await desktop.writeFile('/file', ''), true)
})

test('directory and path callbacks each call the captured host operation once', async t => {
  const request = t.mock.fn(async ({ func }) => func === 'readdir' ? ['a'] : '/a')
  const { readdir, realpath, access } = await load(request)
  const cb = t.mock.fn(() => 'done')
  assert.equal(readdir('/', cb), undefined)
  assert.equal(realpath('a', cb), undefined)
  assert.equal(await access('/a', 0, cb), 'done')
  assert.deepEqual(cb.mock.calls.map(c => c.arguments), [[undefined, ['a']], [undefined, '/a'], [null, '/a']])
  assert.deepEqual(request.mock.calls.map(c => c.arguments[0]), [
    { action: 'fs', func: 'readdir', args: ['/'] },
    { action: 'fs', func: 'realpath', args: ['a'] },
    { action: 'fs', func: 'access', args: ['/a', 0] }
  ])
})

test('stat restores predicates and failed callbacks receive the original error exactly once', async t => {
  const error = new Error('missing')
  const fs = await load(async () => { throw error })
  for (const func of ['stat', 'readdir', 'realpath', 'access']) {
    const cb = t.mock.fn(() => ({}))
    fs[func]('/missing', cb)
    await setImmediate()
    assert.deepEqual(cb.mock.calls.map(c => c.arguments), [[error]], func)
  }
  window.fs.statCustom = async () => ({ isD: true, isF: false })
  const cb = t.mock.fn()
  fs.stat('/', cb)
  await setImmediate()
  const [err, stat] = cb.mock.calls[0].arguments
  assert.equal(err, undefined)
  assert.equal(stat.isDirectory(), true)
  assert.equal(stat.isFile(), false)
})

test('descriptor callbacks preserve offsets and exchange base64 data with the host', async t => {
  const results = { openCustom: 5, readCustom: { n: 2, newArr: 'AP8=' }, writeCustom: 1, closeCustom: true }
  const request = t.mock.fn(async ({ func }) => results[func])
  const { open, read, write, close } = await load(request)
  const bytes = new Uint8Array([0, 255])
  const run = (fn, ...args) => new Promise(resolve => fn(...args, (...reply) => resolve(reply)))
  assert.deepEqual(await run(open, '/a', 'wx', 0o600), [undefined, 5])
  assert.deepEqual(await run(read, 5, bytes, 0, 2, null), [undefined, 2, bytes])
  assert.deepEqual(await run(write, 5, bytes), [undefined, 1])
  assert.deepEqual(await run(close, 5), [undefined, true])
  assert.deepEqual(request.mock.calls.map(c => c.arguments[0].args), [
    ['/a', 'wx', 0o600], [5, 2, 0, 2, null], [5, 'AP8='], [5]
  ])
})
