const { test } = require('node:test')
const assert = require('node:assert/strict')

test('markup is escaped only where Electron would pass it to the desktop', async () => {
  const { plainTextBody } = await import('../../client/common/desktop-notification.js')
  const body = '<a href="https://example.com">1 & 2</a>'
  assert.equal(plainTextBody(body, true), '&lt;a href="https://example.com"&gt;1 &amp; 2&lt;/a&gt;')
  assert.equal(plainTextBody(body, false), body)
})

test('showDesktopNotification escapes the body in the Linux app, not in the web app', async t => {
  const original = global.window
  t.after(() => { global.window = original })
  const bodies = []
  class Notification {
    static permission = 'granted'
    constructor (title, { body, tag }) { bodies.push([body, tag]) }
  }
  // platform.js was loaded without a window: neither Windows nor macOS.
  global.window = { et: {}, Notification }
  const { showDesktopNotification } = await import('../../client/common/desktop-notification.js')
  showDesktopNotification({ body: '<b>1 & 2</b>', tag: 'x' }, () => {})
  global.window.et.isWebApp = true
  showDesktopNotification({ body: '<b>1 & 2</b>', tag: 'x' }, () => {})
  assert.deepEqual(bodies, [['&lt;b&gt;1 &amp; 2&lt;/b&gt;', 'x'], ['<b>1 & 2</b>', 'x']])
})
