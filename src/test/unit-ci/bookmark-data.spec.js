const { test } = require('node:test')
const assert = require('node:assert/strict')

test('collection lookups retain key types, insertion order and the last value for duplicate keys', async () => {
  const { default: buildMap } = await import('../../client/common/build-map.ts')
  const { buildConst } = await import('../../client/common/build-const.ts')
  const rows = [{ id: 1, name: 'a' }, { id: '1', name: 'b' }, { id: 1, name: 'c' }]
  assert.deepEqual([...buildMap(rows)], [[1, rows[2]], ['1', rows[1]]])
  assert.equal(buildMap(rows, 'name').get('b'), rows[1])
  assert.equal(buildMap().size, 0)
  assert.deepEqual(Object.entries(buildConst(['ssh', 'ftp', 'ssh'])), [['ssh', 'ssh'], ['ftp', 'ftp']])
})

test('profile differences are detached copies in input order and keep numeric and string IDs distinct', async () => {
  const { default: compare } = await import('../../client/common/data-compare.ts')
  const before = [{ id: 1, data: [0] }, { id: '1', data: [1] }]
  const after = [{ id: 'b' }, { id: '1', data: [2] }, { id: 'a' }]
  const diff = compare(before, after)
  assert.deepEqual(diff, { updated: [after[1]], added: [after[0], after[2]], removed: [before[0]] })
  assert.notEqual(diff.updated[0].data, after[1].data)
  assert.notEqual(diff.removed[0].data, before[0].data)
  assert.deepEqual(compare(null, after), { updated: [], added: [], removed: [] })
  assert.deepEqual(compare(before, undefined), { updated: [], added: [], removed: [] })
})

test('bookmark form lookup skips the serialized startup placeholder', async () => {
  const { default: findGroup } = await import('../../client/common/find-bookmark-group-id.ts')
  const { getColorFromCategory, getIconFromCategory } = await import('../../client/common/get-category-color.ts')
  const pending = JSON.stringify({ id: 'default', bookmarkIds: [] })
  assert.equal(findGroup([pending], 'saved'), 'default')
  const groups = [pending, { id: 7, bookmarkIds: ['saved'], color: '#123456', icon: 'icon:ubuntu' }]
  assert.equal(findGroup(groups, 'saved'), 7)
  assert.equal(getColorFromCategory(groups, 7), '#123456')
  assert.equal(getIconFromCategory(groups, 7), 'icon:ubuntu')
})

test('group lookup and export match exact IDs, preserve ancestors and keep only selected memberships', async () => {
  const { default: findGroup } = await import('../../client/common/find-bookmark-group-id.ts')
  const { filterBookmarksForExport, buildBookmarkExportPayload } = await import('../../client/common/bookmark-export-filter.ts')
  const groups = [
    { id: 2, bookmarkIds: [1], bookmarkGroupIds: ['2'] },
    { id: '2', bookmarkIds: ['1'] }
  ]
  const bookmarks = [{ id: 1 }, null, { id: '1' }]
  assert.equal(findGroup(groups, 1), 2)
  assert.equal(findGroup(groups, '1'), '2')
  assert.equal(findGroup(groups, 'missing'), 'default')
  assert.deepEqual(filterBookmarksForExport(bookmarks, groups, null).ids, [1, '1'])
  const { ids } = filterBookmarksForExport(bookmarks, groups, { ids: ['1'] })
  assert.deepEqual(ids, ['1'])
  assert.deepEqual(buildBookmarkExportPayload(bookmarks, groups, ids), {
    bookmarks: [{ id: '1' }],
    bookmarkGroups: [
      { id: 2, bookmarkIds: [], bookmarkGroupIds: ['2'] },
      { id: '2', bookmarkIds: ['1'], bookmarkGroupIds: [] }
    ]
  })
})

test('legacy connections retain script defaults, port types and global proxy fallback', async () => {
  const { buildRunScripts } = await import('../../client/common/build-run-scripts.ts')
  const { buildSshTunnels } = await import('../../client/common/build-ssh-tunnel.ts')
  const { default: getProxy } = await import('../../client/common/get-proxy.ts')
  assert.deepEqual(buildRunScripts({ loginScript: 'pwd', loginScriptDelay: null }), [{ delay: 0, script: 'pwd' }])
  const tunnel = { sshTunnel: 'forwardLocalToRemote', sshTunnelRemoteHost: 'host', sshTunnelLocalPort: 1234, sshTunnelRemotePort: '22' }
  assert.deepEqual(buildSshTunnels({ ...tunnel, title: 'ignored' }), [tunnel])
  const config = { enableGlobalProxy: true, proxy: 'global' }
  assert.equal(getProxy({ proxy: 'tab' }, config), 'tab')
  assert.equal(getProxy({ proxy: {} }, config), 'global')
  assert.equal(getProxy({ proxy: '' }, { ...config, enableGlobalProxy: false }), '')
})
