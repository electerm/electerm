const assert = require('node:assert/strict')
const { test } = require('node:test')
const load = require('../common/load-store-actions')

test('terminal suggestions keep only text commands from responses and the persisted cache', async () => {
  const stored = [
    { command: 'pwd', type: 'AI' },
    { command: 1, type: 'AI' },
    null,
    { command: 'other', type: 'unknown' }
  ]
  const store = { activeAIConfig: { id: 'test', roleAI: 'fixture' }, aiConfigMissing: () => false }
  const Dropdown = await load('../components/terminal/terminal-command-dropdown.tsx', { store }, {
    '@electerm/manate/react/class-components': require('react'),
    '../../common/cache': { aiSuggestionsCache: { get: () => stored } }
  })
  const dropdown = new Dropdown({})
  dropdown.setState = patch => Object.assign(dropdown.state, patch)
  const parsed = dropdown.parseAiSuggestions({ response: '["pwd",null,1,{},"ls"]' })
  assert.deepEqual(Array.from(parsed, item => item.command), ['pwd', 'ls'])
  assert.equal(dropdown.parseAiSuggestions({ response: '{}' }).length, 0)
  await dropdown.getAiSuggestions({ stopPropagation () {} })
  assert.deepEqual(dropdown.state.aiSuggestions, [stored[0]])
  assert.equal(dropdown.state.loadingAiSuggestions, false)
  assert.equal(stored.length, 4)
})
