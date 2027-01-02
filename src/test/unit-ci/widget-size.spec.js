const { test } = require('node:test')
const assert = require('node:assert/strict')

test('online widget sizes move to MB once the KB figure rounds to 1024', async () => {
  const { formatWidgetSize } = await import('../../client/components/widgets/widget-size.ts')
  assert.equal(formatWidgetSize(0), '0 B')
  assert.equal(formatWidgetSize(1023), '1023 B')
  assert.equal(formatWidgetSize(1536), '2 KB')
  assert.equal(formatWidgetSize(1047551), '1023 KB')
  assert.equal(formatWidgetSize(1048064), '1.0 MB')
  assert.equal(formatWidgetSize(1048576), '1.0 MB')
  assert.equal(formatWidgetSize(1.5 * 1024 * 1024), '1.5 MB')
})
