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

test('temporary follows the feed timer and untilViewed follows unread output', async () => {
  const { showOutputIcon } = await load()
  const feed = { terminalOnData: 'feed', unseen: false }
  const unread = { terminalOnData: '', unseen: true }
  assert.equal(showOutputIcon({ mode: 'temporary', ...feed }), true)
  assert.equal(showOutputIcon({ mode: 'temporary', ...unread }), false)
  assert.equal(showOutputIcon({ mode: 'untilViewed', ...feed }), false)
  assert.equal(showOutputIcon({ mode: 'untilViewed', ...unread }), true)
  assert.equal(showOutputIcon({ mode: 'off', terminalOnData: 'feed', unseen: true }), false)
  assert.equal(showOutputIcon(feed), true)
})

test('a password prompt always takes priority over the output icon', async () => {
  const { showOutputIcon } = await load()
  for (const mode of ['temporary', 'untilViewed', 'off']) {
    assert.equal(showOutputIcon({ mode, terminalOnData: 'password', unseen: true }), false)
  }
})

test('only untilViewed records output on hidden tabs', async () => {
  const { shouldMarkUnseenOutput } = await load()
  assert.equal(shouldMarkUnseenOutput({ mode: 'untilViewed', visible: false }), true)
  assert.equal(shouldMarkUnseenOutput({ mode: 'untilViewed', visible: true }), false)
  assert.equal(shouldMarkUnseenOutput({ mode: 'temporary', visible: false }), false)
  assert.equal(shouldMarkUnseenOutput({ mode: 'off', visible: false }), false)
  assert.equal(shouldMarkUnseenOutput({ mode: undefined, visible: false }), false)
})
