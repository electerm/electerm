const { test } = require('node:test')
const assert = require('node:assert/strict')

async function load () {
  return import('../../client/common/tab-bell.js')
}

const none = { mark: false, desktop: false }

test('only desktop opt-in with undecided permission asks the browser', async () => {
  const { requestBellPermission } = await load()
  let requests = 0
  const api = {
    permission: 'default',
    requestPermission () {
      requests++
      return Promise.reject(new Error('Permission unavailable'))
    }
  }
  await requestBellPermission('tabIconAndDesktop', undefined)
  await requestBellPermission('off', api)
  await requestBellPermission('tabIcon', api)
  for (const permission of ['granted', 'denied']) {
    await requestBellPermission('tabIconAndDesktop', { ...api, permission })
  }
  assert.equal(requests, 0)
  await requestBellPermission('tabIconAndDesktop', api)
  assert.equal(requests, 1)
})

test('unknown or missing terminal bell modes fall back to tabIcon', async () => {
  const { terminalBellMode } = await load()
  assert.equal(terminalBellMode(undefined), 'tabIcon')
  assert.equal(terminalBellMode('bogus'), 'tabIcon')
  assert.equal(terminalBellMode('off'), 'off')
  assert.equal(terminalBellMode('tabIconAndDesktop'), 'tabIconAndDesktop')
})

test('bell is ignored when off or in the tab the user is looking at', async () => {
  const { bellAttention } = await load()
  assert.deepEqual(bellAttention({ mode: 'off', visible: false, windowFocused: false }), none)
  assert.deepEqual(bellAttention({ mode: 'tabIcon', visible: true, windowFocused: true }), none)
  assert.deepEqual(bellAttention({ mode: 'tabIconAndDesktop', visible: true, windowFocused: true }), none)
})

test('tabIcon marks hidden tabs and never notifies the desktop', async () => {
  const { bellAttention } = await load()
  assert.deepEqual(
    bellAttention({ mode: 'tabIcon', visible: false, windowFocused: true }),
    { mark: true, desktop: false }
  )
  assert.deepEqual(
    bellAttention({ mode: 'tabIcon', visible: false, windowFocused: false }),
    { mark: true, desktop: false }
  )
  assert.deepEqual(bellAttention({ mode: 'tabIcon', visible: true, windowFocused: false }), none)
  // The default (missing setting) behaves as tabIcon.
  assert.deepEqual(
    bellAttention({ mode: undefined, visible: false, windowFocused: false }),
    { mark: true, desktop: false }
  )
})

test('tabIconAndDesktop also notifies the desktop when the window is unfocused', async () => {
  const { bellAttention } = await load()
  assert.deepEqual(
    bellAttention({ mode: 'tabIconAndDesktop', visible: false, windowFocused: true }),
    { mark: true, desktop: false }
  )
  assert.deepEqual(
    bellAttention({ mode: 'tabIconAndDesktop', visible: false, windowFocused: false }),
    { mark: true, desktop: true }
  )
  // Visible tab but the user is in another window: notify, nothing to mark.
  assert.deepEqual(
    bellAttention({ mode: 'tabIconAndDesktop', visible: true, windowFocused: false }),
    { mark: false, desktop: true }
  )
})

test('desktop bell notifications are rate limited per tab', async () => {
  const { bellNotifyAllowed, forgetBellNotify, bellNotifyIntervalMs } = await load()
  assert.equal(bellNotifyAllowed('a', 1000), true)
  assert.equal(bellNotifyAllowed('a', 1000 + bellNotifyIntervalMs - 1), false)
  assert.equal(bellNotifyAllowed('b', 1001), true)
  assert.equal(bellNotifyAllowed('a', 1000 + bellNotifyIntervalMs), true)
  forgetBellNotify('a')
  assert.equal(bellNotifyAllowed('a', 1000 + bellNotifyIntervalMs + 1), true)
})

test('a message replaces the plain bell sent just before it', async () => {
  const { bellNotifyAllowed, bellNotifyIntervalMs } = await load()
  assert.equal(bellNotifyAllowed('bell-first', 1000), true)
  assert.equal(bellNotifyAllowed('bell-first', 1001, true), true)
  // The interval restarts at the message, for bells and messages alike, so a
  // loop that sends both cannot get around the limit.
  assert.equal(bellNotifyAllowed('bell-first', 1002), false)
  assert.equal(bellNotifyAllowed('bell-first', 1003, true), false)
  assert.equal(bellNotifyAllowed('bell-first', 1000 + bellNotifyIntervalMs), false)
  assert.equal(bellNotifyAllowed('bell-first', 1001 + bellNotifyIntervalMs), true)
})

test('a plain bell never replaces the message sent just before it', async () => {
  const { bellNotifyAllowed } = await load()
  assert.equal(bellNotifyAllowed('message-first', 1000, true), true)
  assert.equal(bellNotifyAllowed('message-first', 1001), false)
  assert.equal(bellNotifyAllowed('message-first', 1002, true), false)
})
