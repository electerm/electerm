const { test } = require('node:test')
const assert = require('node:assert/strict')

test('the shortcut bar preserves custom keys and falls back on incomplete saved data', async t => {
  const values = new Map()
  global.window = {
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value)
    }
  }
  t.after(() => { delete global.window })
  const { loadActive, saveActive, defaultActive } = await import('../../client/components/terminal/shortcut-bar-defs.ts')
  const custom = { id: 'custom-1', label: 'Alt+Up', data: '\x1b\x1b[A', custom: true }
  const keys = [custom, { id: 'enter', label: 'Enter', data: '\r' }]
  saveActive(keys)
  assert.deepEqual(loadActive(), keys)
  for (const invalid of [[], [custom, null], [custom, { id: 'enter', label: 'Enter' }]]) {
    values.set('shortcut-bar-buttons', JSON.stringify(invalid))
    assert.deepEqual(loadActive(), defaultActive())
  }
})
