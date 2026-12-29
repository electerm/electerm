const { test } = require('node:test')
const assert = require('node:assert/strict')

function setup (t, bookmarks) {
  global.window = { store: { bookmarks } }
  t.after(() => {
    delete global.window
  })
  return import('../../client/components/remote-monitor/watcher-toggle.js')
}

const cpu = { id: 'cpu', name: 'CPU', command: 'uptime', interval: 5, enabled: true }
const disk = { id: 'disk', name: 'Disk', command: 'df', interval: 5, enabled: true }

test('a tab toggle changes only the requested flag on the latest source bookmark', async t => {
  const tab = { id: 'session', srcId: 'source', watchers: [{ ...cpu }, { ...disk }] }
  const edited = { ...cpu, name: 'Load', command: 'uptime -p', interval: 10, color: 'blue' }
  const reordered = { ...disk, command: 'df -h', enabled: false }
  const added = { id: 'memory', command: 'free' }
  const source = { id: 'source', watchers: structuredClone([reordered, added, edited]) }
  const other = { id: 'session', watchers: [{ ...cpu }] }
  const { setWatcherEnabled } = await setup(t, [other, source])

  setWatcherEnabled(tab, 'cpu')

  assert.deepEqual(source.watchers, [reordered, added, { ...edited, enabled: false }])
  assert.deepEqual(other.watchers, [cpu])
  assert.deepEqual(tab.watchers, [{ ...cpu, enabled: false }, disk])
})

test('a stale tab applies its chosen state even if a peer already disabled the watcher', async t => {
  const tab = { srcId: 'source', watchers: [{ ...cpu }] }
  const source = { id: 'source', watchers: [{ ...cpu, enabled: false }] }
  const { setWatcherEnabled } = await setup(t, [source])

  setWatcherEnabled(tab, 'cpu')

  assert.deepEqual(tab.watchers, [{ ...cpu, enabled: false }])
  assert.deepEqual(source.watchers, [{ ...cpu, enabled: false }])

  setWatcherEnabled(tab, 'cpu')
  assert.deepEqual(tab.watchers, [cpu])
  assert.deepEqual(source.watchers, [cpu])
})

test('a tab toggle does not restore a watcher removed by a peer', async t => {
  const tab = { srcId: 'source', watchers: [{ ...cpu, enabled: false }] }
  const source = { id: 'source', watchers: [{ ...disk }] }
  const { setWatcherEnabled } = await setup(t, [source])

  setWatcherEnabled(tab, 'cpu')

  assert.deepEqual(tab.watchers, [cpu])
  assert.deepEqual(source.watchers, [disk])
})

test('a tab still toggles locally after its bookmark is deleted', async t => {
  const tab = { srcId: 'deleted', watchers: [{ ...cpu }] }
  const bookmarks = []
  const { setWatcherEnabled } = await setup(t, bookmarks)

  setWatcherEnabled(tab, 'cpu')

  assert.deepEqual(tab.watchers, [{ ...cpu, enabled: false }])
  assert.deepEqual(bookmarks, [])
})
