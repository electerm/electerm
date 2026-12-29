const { test } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { createProfileData } = require('../../app/lib/profile-data')

function setup (t) {
  const load = Module._load
  const stub = t.mock.method(Module, '_load', function (name, ...args) {
    if (name === '../common/log') return {}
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
  const win = { show: t.mock.fn() }
  const save = t.mock.fn(async patch => Object.assign(config, patch))
  initShortCut(globalShortcut, () => win, config)
  const { checkHotkey, saveUserConfig } = withHotkeyRegistration(globalShortcut, () => win, save)
  const profile = createProfileData({ tables: [], getConfig: () => config, saveUserConfig, notify: () => {} })
  const check = key => profile.enqueue(() => checkHotkey(key))
  const commit = async (owner, hotkey, rest) => (await profile.commit(owner, 'config', { before: { hotkey: 'F8' }, after: { hotkey, ...rest } })).conflict
  return { check, commit, config, bindings, unavailable, save, win }
}

test('a stale hotkey edit leaves the winning window’s native shortcut active', async t => {
  const { check, commit, config, bindings, win } = setup(t)
  assert.equal(await check('F9'), true)
  assert.equal(await commit(1, 'F9'), false)
  assert.equal(await check('F10'), true)
  assert.equal(await commit(2, 'F10'), true)
  assert.equal(config.hotkey, 'F9')
  assert.deepEqual([...bindings.keys()], ['F9'])
  bindings.get('F9')()
  assert.equal(win.show.mock.callCount(), 1)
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
  assert.equal(await commit(1, ''), false)
  assert.equal(config.hotkey, '')
  assert.equal(bindings.size, 0)
})
