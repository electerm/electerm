const { test } = require('node:test')
const assert = require('node:assert/strict')
const { registerHooks } = require('node:module')
const resolvePageSettings = require('../common/resolve-page-settings')

async function setup (t) {
  const hook = registerHooks({ resolve: resolvePageSettings })
  global.window = { et: { isWebApp: true }, store: {}, translate: key => key }
  t.after(() => {
    hook.deregister()
    delete global.window
  })
  return import('../../client/components/setting-panel/page-settings.ts')
}

test('preferences read only the requested catalog and reflect late-loaded choices', async t => {
  const { pageSettings, resolveField } = await setup(t)
  const themes = t.mock.fn(() => [{ id: 7, name: 'Day', uiThemeConfig: { main: '#fff' } }])
  window.store.getSidebarList = themes
  const fields = pageSettings()
  assert.deepEqual(resolveField(fields.language).options, [])
  window.et.langs = [{ id: 'de', name: 'Deutsch' }]
  window.et.fonts = ['Mono']
  assert.deepEqual(resolveField(fields.language).options, [{ value: 'de', label: 'Deutsch' }])
  assert.deepEqual(resolveField(fields.fontFamily).suggestions, ['Mono'])
  assert.equal(themes.mock.callCount(), 0)
  assert.deepEqual(resolveField(fields.theme).options, [{ value: 7, label: 'Day', appearance: 'light' }])
  assert.equal(themes.mock.callCount(), 1)
})

test('preference validation checks parsed values and keeps configured choices out of agent errors', async t => {
  const { pageSettings, validateValue, defaultValidationMessages } = await setup(t)
  const fields = pageSettings()
  const check = (key, value, messages) => validateValue(key, value, fields[key], messages)
  check('onStartSessions', 'workspace')
  check('onStartSessions', ['bookmark'])
  check('keywords', [{ keyword: 'error', color: 'red' }])
  assert.throws(() => check('onStartSessions', [7]), /bookmark-id/)
  assert.throws(() => check('keywords', [null]), /examples/)
  assert.throws(() => check('keywords', [{ keyword: '[', color: 'red' }]), /keywords\[0\].keyword is not a valid RegExp/)
  assert.throws(() => check('keywords', [{ keyword: '' }]), /keywords\[0\].color/)
  assert.throws(() => check('execMacArgs', ['-l', 0]), /string\[\]/)
  assert.throws(() => check('scrollback', 1000.5), /integer/)
  assert.throws(() => check('sshReadyTimeout', 99), /minimum 100/)
  assert.throws(() => check('fontSize', Infinity), /number/)
  assert.throws(() => check('opacity', 1.1), /between 0-1/)
  assert.throws(() => check('cursorStyle', 'unknown'), { message: 'Invalid option for cursorStyle' })
  assert.throws(() => check('cursorStyle', 'unknown', defaultValidationMessages), /block, underline, bar/)
})
