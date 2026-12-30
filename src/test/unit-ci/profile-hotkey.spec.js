const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { createProfileData } = require('../../app/lib/profile-data')

function setup (t) {
  const load = Module._load
  const stub = t.mock.method(Module, '_load', function (name, ...args) {
    if (name === '../common/log') return { warn: () => {} }
    return load.call(this, name, ...args)
  })
  const { initShortCut, withHotkeyRegistration } = require('../../app/lib/shortcut')
  stub.mock.restore()

  const bindings = new Map()
  const unavailable = new Set()
  const globalShortcut = {
    register (key, callback) {
      if (bindings.has(key) || unavailable.has(key)) return false
      bindings.set(key, callback)
      return true
    },
    unregister: key => bindings.delete(key),
    isRegistered: key => bindings.has(key)
  }
  const config = { hotkey: 'F8' }
  const win = { show: t.mock.fn(), minimize: t.mock.fn(), isFocused: () => false }
  const save = t.mock.fn(async patch => Object.assign(config, patch))
  const init = () => initShortCut(globalShortcut, () => win, config)
  init()
  const { checkHotkey, saveUserConfig } = withHotkeyRegistration(globalShortcut, () => win, save)
  const profile = createProfileData({ tables: [], getConfig: () => config, saveUserConfig, notify: () => {} })
  const check = key => profile.enqueue(() => checkHotkey(key))
  const commit = (owner, hotkey, rest) => profile.commit(owner, 'config', { patch: { hotkey, ...rest } })
  return { check, commit, config, bindings, unavailable, save, win, init, globalShortcut }
}

test('an invalid imported shortcut allows another window to open and a valid shortcut to be saved', async t => {
  const { init, config, globalShortcut, commit, bindings } = setup(t)
  for (const method of ['register', 'unregister', 'isRegistered']) {
    const original = globalShortcut[method]
    globalShortcut[method] = (key, ...args) => {
      if (key === 'invalid') throw new TypeError('Invalid accelerator')
      return original(key, ...args)
    }
  }
  config.hotkey = 'invalid'
  init()
  init()
  await commit(1, 'F9')
  assert.deepEqual([...bindings.keys()], ['F9'])
})

test('the last hotkey save determines the active native shortcut', async t => {
  const { commit, config, bindings, win, init } = setup(t)
  await Promise.all([commit(1, 'F9'), commit(2, 'F10')])
  assert.equal(config.hotkey, 'F10')
  assert.deepEqual([...bindings.keys()], ['F10'])
  const toggle = bindings.get('F10')
  toggle()
  assert.equal(win.show.mock.callCount(), 1)
  win.isFocused = () => true
  init()
  assert.equal(bindings.get('F10'), toggle)
  toggle()
  assert.equal(win.minimize.mock.callCount(), 1)
})

test('a rejected registration or failed save preserves the old hotkey, and clearing it still works', async t => {
  const { check, commit, config, bindings, unavailable, save } = setup(t)
  assert.equal(await check('F8'), true)
  assert.equal(await check('F9'), true)
  // Another application claims the candidate between validation and commit.
  unavailable.add('F9')
  assert.equal(await check('F9'), false)
  await assert.rejects(commit(1, 'F9'), /registration failed/)
  assert.equal(save.mock.callCount(), 0)
  await assert.rejects(commit(1, 'F9', { fontSize: 18 }), /registration failed/)
  assert.deepEqual(config, { hotkey: 'F8', fontSize: 18 })
  assert.deepEqual([...bindings.keys()], ['F8'])

  save.mock.mockImplementationOnce(async () => { throw new Error('save failed') })
  await assert.rejects(commit(1, 'F10'), /save failed/)
  assert.equal(config.hotkey, 'F8')
  assert.deepEqual([...bindings.keys()], ['F8'])
  assert.equal(await check(''), true)
  await commit(1, '')
  assert.equal(config.hotkey, '')
  assert.equal(bindings.size, 0)
})
