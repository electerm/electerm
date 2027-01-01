const { test } = require('node:test')
const assert = require('node:assert/strict')
const { prepareStartupScripts, appendStartupScripts } = require('../../client/components/terminal/startup-scripts.js')
const { waitForFirstPrompt, waitForSettle } = require('../../client/components/terminal/startup-prompt.js')
const { writeShellIntegration } = require('../../client/components/terminal/startup-integration.js')

test('bookmark script rows survive SSH and local scheduling without sharing queue state', () => {
  const expect = Object.freeze({ type: 'expect', prompt: 'Continue?', response: 'yes' })
  const rows = [{ delay: 20 }, null, expect, { script: 'pwd' }, { delay: 30 }]
  const scripts = prepareStartupScripts(rows, () => true)
  assert.deepEqual(scripts, [{ ...expect, row: 3, useCurrentPrompt: true }, { script: 'pwd' }])
  assert.deepEqual(prepareStartupScripts(rows, () => false), [rows[0], rows[3]])

  const items = [{ type: 'startup_directory' }]
  const pane = {}
  appendStartupScripts(items, scripts, () => pane.addon)
  assert.deepEqual(items.map(item => item.type), ['startup_directory', 'expect', 'delayed_script'])
  assert.equal(items[2].isLast, true)
  const sent = []
  pane.addon = { _sendData: (...args) => sent.push(args) }
  items[2].execute()
  assert.deepEqual(sent, [['pwd\r', true]])
})

test('a quiet prompt at the timeout belongs only to its original addon', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const addon = { hasReceivedInitialData: true, getLastOutputTime: () => 0 }
  const queue = { addon, isClosed: () => false }
  const options = { quietMs: 400, timeoutMs: 400, acceptInitialData: true }
  const ready = waitForFirstPrompt(queue, addon, options)
  t.mock.timers.tick(400)
  assert.equal(await ready, true)
  const replaced = waitForFirstPrompt(queue, addon, options)
  queue.addon = {}
  t.mock.timers.tick(100)
  assert.equal(await replaced, false)
})

test('prompt confirmation in the same turn as idle wins and unsubscribes once', async t => {
  const unsubscribe = t.mock.fn()
  let onPrompt
  const settled = waitForSettle({
    addon: { waitForOutputIdle: () => Promise.resolve(true) },
    cmdAddon: {
      onPrompt: fn => {
        onPrompt = fn
        return unsubscribe
      }
    },
    timers: new Set(),
    isClosed: () => false
  })
  onPrompt()
  assert.equal(await settled, 'prompt')
  assert.equal(unsubscribe.mock.callCount(), 1)
})

test('a synchronous integration reply confirms the current shell before the first poll', async t => {
  const events = []
  let confirm
  const addon = {
    onInitialData: fn => fn(),
    startOutputSuppression: (timeout, cb) => {
      events.push('hide')
      confirm = cb
    },
    _sendData: (command, startup) => {
      events.push([command, startup])
      confirm(true)
    },
    getLastOutputTime: assert.fail
  }
  const queue = {
    addon,
    waitForFirstPrompt: async () => true,
    isRemoteShell: () => false,
    resetSubmissions: () => events.push('confirmed')
  }
  t.mock.timers.enable({ apis: ['setInterval'] })
  await writeShellIntegration(queue, addon, 'setup')
  t.mock.timers.tick(200)
  assert.equal(queue.shellInjected, true)
  assert.deepEqual(events, ['hide', ['setup', true], 'confirmed'])
})
