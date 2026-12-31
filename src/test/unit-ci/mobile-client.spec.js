const { test } = require('node:test')
const assert = require('node:assert/strict')

test('native and web mobile clients opt in independently of window width', async t => {
  const { isMobileClient } = await import('../../client/common/mobile-client.js')
  global.window = { innerWidth: 320, et: {}, store: { isTouchDevice: true, isMobile: true } }
  t.after(() => { delete global.window })
  // Touch screens and a narrow window alone do not change Electron behavior.
  assert.equal(isMobileClient(), false)
  window.et.isWebApp = true
  assert.equal(isMobileClient(), true)
  window.store.isMobile = false
  assert.equal(isMobileClient(), false)
  window.store.isTouchDevice = false
  assert.equal(isMobileClient(), false)
  window.matchMedia = query => ({ matches: query === '(pointer: coarse)' })
  assert.equal(isMobileClient(), true)
  window.innerWidth = 1080
  delete window.matchMedia
  window.et = { isMobileApp: true }
  assert.equal(isMobileClient(), true)
})
