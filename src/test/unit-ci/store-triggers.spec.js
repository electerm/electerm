const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('../common/load-store-actions')

async function setup () {
  const refreshed = []
  const store = {
    activeTabId: 'a',
    tabs: [{ id: 'a' }, { id: 'b' }],
    triggers: [],
    updateTab (id, patch) {
      Object.assign(store.tabs.find(t => t.id === id), patch)
    }
  }
  const window = { store }
  const stubs = {
    '@electerm/manate': require('@electerm/manate'),
    '../common/constants/settings.ts': require('../../client/common/constants/settings.ts'),
    '../components/terminal/automation/trigger-engine.ts': await import('../../client/components/terminal/automation/trigger-engine.ts'),
    '../components/common/ref': { getTerminalRef: id => ({ refreshTriggers: () => refreshed.push(id) }) }
  }
  Object.assign(store, await load('item', window, stubs), await load('trigger', window, stubs))
  return { store, refreshed }
}

test('global trigger writes normalize sparse rules and preserve exact IDs during edits', async () => {
  const { store, refreshed } = await setup()
  store.addTrigger({ id: 7, match: { value: 'ready' }, mode: 'unknown', cooldownMs: '0', sendEnter: false })
  store.addTrigger({ id: '7', match: { value: 'done' }, action: { type: 'notify' } })
  store.editTrigger(7, { enabled: false })
  assert.deepEqual(structuredClone(store.triggers[0]), {
    id: 7,
    name: '',
    enabled: false,
    match: { type: 'text', value: 'ready', caseSensitive: false },
    action: { type: 'send', value: '' },
    sendEnter: false,
    mode: 'cooldown',
    cooldownMs: 0
  })
  assert.equal(store.triggers[1].enabled, true)
  assert.equal(store.triggers[1].action.type, 'notify')
  store.delTrigger({ id: '7' })
  assert.deepEqual(store.triggers.map(t => t.id), [7])
  assert.deepEqual(refreshed, ['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b'])
})

test('failed validation leaves both global and session rules untouched without refreshing', async () => {
  const { store, refreshed } = await setup()
  const globals = store.triggers
  assert.match(store.setTriggers([{}])[0], /match.value required/)
  assert.match(store.setSessionTriggers('b', [{ match: { type: 'regex', value: '[' } }])[0], /invalid regex/)
  assert.equal(store.triggers, globals)
  assert.equal(store.tabs[1].triggers, undefined)
  assert.deepEqual(refreshed, [])
})

test('per-tab overrides precede session rules and leave global defaults unchanged', async () => {
  const { store, refreshed } = await setup()
  assert.equal(store.setTriggers([
    { id: 7, enabled: false, match: { value: 'ready' } },
    { id: 'old', match: { value: 'old' } }
  ]).length, 0)
  store.togglePredefinedTrigger(null, 7, true)
  store.togglePredefinedTrigger('a', 'old', false)
  store.togglePredefinedTrigger('missing', 7, true)
  const rules = [{}, { id: 'temp', match: { value: 'done' }, mode: 'once', cooldownMs: 'invalid' }]
  assert.equal(store.setSessionTriggers(undefined, rules).length, 0)
  assert.equal(store.getSessionTriggers().length, 2)
  assert.equal(store.getSessionTriggers('a')[1].cooldownMs, 500)
  assert.deepEqual(Array.from(store.getEffectiveTriggers(store.tabs[0]), t => t.id), [7, 'temp'])
  assert.deepEqual(Array.from(store.getEffectiveTriggers(store.tabs[1]), t => t.id), ['old'])
  assert.deepEqual(refreshed, ['a', 'b', 'a', 'a', 'a'])
})
