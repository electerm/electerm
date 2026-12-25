const { test } = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../client/components/terminal/startup-input-gate.js')

test('buffers ordinary chunks, but never startup writes or password responses', async () => {
  const { StartupInputGate } = await load()
  const gate = new StartupInputGate()
  const addon = {}
  const binary = new Uint8Array([0x41, 0x42])
  gate.begin(addon)
  assert.equal(gate.capture(addon, 'pwd\r', false), true)
  assert.equal(gate.capture(addon, binary, false), true)
  assert.equal(gate.capture(addon, 'cd -- /tmp\r', true), false)
  assert.equal(gate.capture(addon, 'password\r', true), false)
  const sent = []
  gate.release(addon, data => sent.push(data))
  assert.deepEqual(sent, ['pwd\r', binary])
  gate.release(addon, data => sent.push(data))
  assert.equal(sent.length, 2)
})

test('capture passes through while no directory stage is waiting', async () => {
  const { StartupInputGate } = await load()
  const gate = new StartupInputGate()
  assert.equal(gate.capture({}, 'pwd\r'), false)
  gate.begin({})
  assert.equal(gate.capture({}, 'other connection\r'), false)
})

test('old connection release cannot drain a new generation', async () => {
  const { StartupInputGate } = await load()
  const gate = new StartupInputGate()
  const old = {}
  const fresh = {}
  gate.begin(old)
  gate.capture(old, 'old\r', false)
  gate.begin(fresh)
  gate.capture(fresh, 'new\r', false)
  const sent = []
  gate.release(old, data => sent.push(data))
  assert.deepEqual(sent, [])
  gate.release(fresh, data => sent.push(data))
  assert.deepEqual(sent, ['new\r'])
  gate.begin(fresh)
  gate.capture(fresh, 'disposed\r', false)
  gate.dispose()
  gate.release(fresh, data => sent.push(data))
  assert.deepEqual(sent, ['new\r'])
})

test('release is re-entrant safe: input during replay is not buffered again', async () => {
  const { StartupInputGate } = await load()
  const gate = new StartupInputGate()
  const addon = {}
  gate.begin(addon)
  gate.capture(addon, 'first\r', false)
  const sent = []
  gate.release(addon, data => {
    sent.push(data)
    if (data === 'first\r') {
      assert.equal(gate.capture(addon, 'typed during replay\r'), false)
    }
  })
  assert.deepEqual(sent, ['first\r'])
})

test('isActive only answers for the current connection', async () => {
  const { StartupInputGate } = await load()
  const gate = new StartupInputGate()
  const addon = {}
  assert.equal(gate.isActive(addon), false)
  gate.begin(addon)
  assert.equal(gate.isActive(addon), true)
  assert.equal(gate.isActive({}), false)
  gate.dispose()
  assert.equal(gate.isActive(addon), false)
})
