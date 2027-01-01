const { test } = require('node:test')
const assert = require('node:assert/strict')

test('a document without focus still reports an open input menu', async t => {
  const { default: hasActiveInput } = await import('../../client/common/has-active-input.ts')
  const original = global.document
  t.after(() => {
    if (original === undefined) delete global.document
    else global.document = original
  })
  const menu = {}
  global.document = { activeElement: null, querySelector: () => null }
  assert.equal(hasActiveInput(), null)
  document.querySelector = () => menu
  assert.equal(hasActiveInput(), menu)
  document.activeElement = { tagName: 'INPUT', classList: { contains: name => name === 'ant-input-search' } }
  assert.equal(hasActiveInput(), true)
})
