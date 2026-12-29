const { test } = require('node:test')
const assert = require('node:assert/strict')

async function setup (t, quota) {
  const items = new Map()
  const localStorage = {
    getItem: key => items.get(key) ?? null,
    removeItem: key => items.delete(key),
    setItem (key, value) {
      const next = new Map(items).set(key, value)
      const size = [...next.values()].reduce((total, str) => total + str.length, 0)
      if (size > quota) throw new DOMException('Storage full', 'QuotaExceededError')
      items.set(key, value)
    }
  }
  const mirror = t.mock.fn(async () => {})
  global.window = { localStorage, et: {}, store: {}, pre: { runGlobalAsync: mirror } }
  t.after(() => { delete global.window })
  const ls = await import('../../client/common/safe-local-storage.js')
  return { ls, localStorage, mirror }
}

test('window restore frees space before expanding preferences on a reused origin', async t => {
  const { ls, localStorage } = await setup(t, 12)
  localStorage.setItem('workspace', 'old tabs')
  localStorage.setItem('sidebar', 'left')
  const snapshot = { layout: 'columns', sidebar: null, workspace: 'tabs' }
  ls.restoreWindowStorage(new Set(Object.keys(snapshot)), snapshot)
  for (const [key, value] of Object.entries(snapshot)) {
    assert.equal(localStorage.getItem(key), value)
  }
})

test('an oversized workspace stays readable and mirrored through unrelated changes', async t => {
  const { ls, localStorage, mirror } = await setup(t, 12)
  localStorage.setItem('workspace', '"old"')
  localStorage.setItem('term:sess:1', 'keep')
  const snapshot = { workspace: '["restored tabs"]', layout: 'rows' }
  ls.restoreWindowStorage(new Set(Object.keys(snapshot)), snapshot)
  assert.equal(localStorage.getItem('workspace'), null)
  assert.deepEqual(ls.safeGetItemJSON('workspace'), ['restored tabs'])
  assert.throws(() => ls.safeSetItemOnce('unmirrored', 'cannot fit'), { name: 'QuotaExceededError' })
  ls.setItem('layout', 'grid')
  await Promise.resolve()
  assert.deepEqual(mirror.mock.calls[0].arguments, ['windowStorage', { ...snapshot, layout: 'grid' }])

  // The startup watcher immediately writes the current workspace again.
  ls.safeSetItemJSON('workspace', ['restored tabs', 'new'])
  await Promise.resolve()
  assert.equal(mirror.mock.calls[1].arguments[1].workspace, '["restored tabs","new"]')
  assert.equal(localStorage.getItem('term:sess:1'), 'keep')
  ls.safeSetItemJSON('workspace', [])
  assert.equal(localStorage.getItem('workspace'), '[]')
  assert.deepEqual(ls.safeGetItemJSON('workspace'), [])
  ls.safeSetItemJSON('workspace', ['too large'])
  ls.removeItem('workspace')
  await Promise.resolve()
  assert.equal(mirror.mock.calls[2].arguments[1].workspace, null)
})
