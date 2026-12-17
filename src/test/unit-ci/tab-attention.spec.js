const { test } = require('node:test')
const assert = require('node:assert/strict')

async function load () {
  return import('../../client/common/tab-attention.js')
}

test('unknown or missing unseen output modes fall back to temporary', async () => {
  const { unseenOutputMode } = await load()
  assert.equal(unseenOutputMode(undefined), 'temporary')
  assert.equal(unseenOutputMode('bogus'), 'temporary')
  assert.equal(unseenOutputMode('off'), 'off')
  assert.equal(unseenOutputMode('untilViewed'), 'untilViewed')
})

test('the output icon is hidden only when the mode is off', async () => {
  const { showOutputIcon } = await load()
  assert.equal(showOutputIcon('off'), false)
  assert.equal(showOutputIcon('temporary'), true)
  assert.equal(showOutputIcon('untilViewed'), true)
  assert.equal(showOutputIcon(undefined), true)
})

test('the unseen output dot marks hidden tabs, only in untilViewed mode', async () => {
  const { shouldMarkUnseenOutput } = await load()
  assert.equal(shouldMarkUnseenOutput({ mode: 'untilViewed', visible: false }), true)
  assert.equal(shouldMarkUnseenOutput({ mode: 'untilViewed', visible: true }), false)
  assert.equal(shouldMarkUnseenOutput({ mode: 'temporary', visible: false }), false)
  assert.equal(shouldMarkUnseenOutput({ mode: 'off', visible: false }), false)
  assert.equal(shouldMarkUnseenOutput({ mode: undefined, visible: false }), false)
})
