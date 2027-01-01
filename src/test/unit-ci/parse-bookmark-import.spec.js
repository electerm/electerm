const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let parseBookmarkImport
let collectUncategorizedBookmarks

before(async () => {
  const mod = await import('../../client/common/parse-bookmark-import.ts')
  parseBookmarkImport = mod.default
  const uncategorized = await import('../../client/common/bookmark-uncategorized.js')
  collectUncategorizedBookmarks = uncategorized.collectUncategorizedBookmarks
})

const bookmark = (id, extra = {}) => ({ id, title: id, host: id + '.example.com', ...extra })

describe('parseBookmarkImport', () => {
  test('a bare bookmark array imports as uncategorized bookmarks', () => {
    const arr = [bookmark('a'), bookmark('b')]
    const { bookmarks, bookmarkGroups } = parseBookmarkImport(arr)
    assert.deepStrictEqual(bookmarks, arr)
    assert.deepStrictEqual(bookmarkGroups, [])
    // and the sweep turns all of them into one category
    const group = collectUncategorizedBookmarks(bookmarks, bookmarkGroups, { stamp: 's' })
    assert.deepStrictEqual(group.bookmarkIds, ['a', 'b'])
  })

  test('a { bookmarks, bookmarkGroups } object keeps the categories', () => {
    const groups = [{ id: 'g1', title: 'g1', bookmarkIds: ['a'], bookmarkGroupIds: [] }]
    const { bookmarks, bookmarkGroups } = parseBookmarkImport({
      bookmarks: [bookmark('a'), bookmark('b')],
      bookmarkGroups: groups
    })
    assert.equal(bookmarks.length, 2)
    assert.deepStrictEqual(bookmarkGroups, groups)
    const created = collectUncategorizedBookmarks(bookmarks, bookmarkGroups, { stamp: 's' })
    assert.deepStrictEqual(created.bookmarkIds, ['b'])
  })

  test('a wrapper without a bookmarkGroups array still imports its bookmarks', () => {
    const { bookmarks, bookmarkGroups } = parseBookmarkImport({
      bookmarks: [bookmark('a')]
    })
    assert.equal(bookmarks.length, 1)
    assert.deepStrictEqual(bookmarkGroups, [])
  })

  test('a single bookmark object imports as one uncategorized bookmark', () => {
    const one = bookmark('only')
    const { bookmarks, bookmarkGroups } = parseBookmarkImport(one)
    assert.deepStrictEqual(bookmarks, [one])
    assert.deepStrictEqual(bookmarkGroups, [])
    const group = collectUncategorizedBookmarks(bookmarks, bookmarkGroups, { stamp: 's' })
    assert.deepStrictEqual(group.bookmarkIds, ['only'])
  })

  test('a single serial or web bookmark is recognized too', () => {
    const serial = { id: 's1', title: 'com3', path: 'COM3', type: 'serial' }
    assert.deepStrictEqual(parseBookmarkImport(serial).bookmarks, [serial])
    const web = { id: 'w1', title: 'router', url: 'http://192.168.1.1', type: 'web' }
    assert.deepStrictEqual(parseBookmarkImport(web).bookmarks, [web])
  })

  test('a single local terminal needs no host, serial path or URL', () => {
    const local = { id: 'l1', title: 'Terminal', type: 'local', startDirectoryLocal: '/tmp' }
    assert.deepStrictEqual(parseBookmarkImport(local).bookmarks, [local])
  })

  test('rejects a malformed row ID before applying any part of a batch', () => {
    const valid = bookmark('first')
    const bad = { host: 'bad.example', id: { bad: 1 } }
    assert.throws(() => parseBookmarkImport([valid, bad]), /bookmarks\[1\]\.id/)
    assert.throws(() => parseBookmarkImport({ ...valid, _id: true }), /bookmarks\[0\]\._id/)
    assert.throws(() => parseBookmarkImport({
      bookmarks: [valid], bookmarkGroups: [{ id: ['bad'] }]
    }), /bookmarkGroups\[0\]\.id/)
    assert.throws(() => parseBookmarkImport({ ...valid, _id: 'other' }), /Inconsistent bookmarks/)
  })

  test('rejects non-object rows and non-finite IDs and keeps legacy ID types', async () => {
    const { normalizeImportIds } = await import('../../client/common/validate-import-ids.ts')
    for (const row of [null, false, [], 'text', { id: Infinity }, { _id: NaN }]) {
      assert.throws(() => parseBookmarkImport([bookmark('valid'), row]), /Invalid bookmarks\[1\]/)
    }
    assert.throws(() => normalizeImportIds(null, 'bookmarks'), /Expected an array of bookmarks/)
    const rows = [{ id: '', _id: 1 }, { id: '1', _id: null }]
    assert.deepEqual(normalizeImportIds(rows, 'bookmarks'), [{ id: 1 }, { id: '1' }])
    assert.equal(rows[0]._id, 1)
  })

  test('rejects numeric zero before generating IDs can break folder references', () => {
    for (const id of [{ id: 0 }, { _id: 0 }, { id: 'saved', _id: 0 }, { id: 0, _id: 'saved' }]) {
      assert.throws(() => parseBookmarkImport({
        bookmarks: [{ host: 'a', ...id }],
        bookmarkGroups: [{ id: 'home', bookmarkIds: [0] }]
      }), /Invalid bookmarks/)
    }
    assert.throws(() => parseBookmarkImport({
      bookmarks: [], bookmarkGroups: [{ id: 0 }]
    }), /Invalid bookmarkGroups/)
    assert.equal(parseBookmarkImport([{ _id: '0' }]).bookmarks[0].id, '0')
  })

  test('assigns distinct IDs and uses legacy storage IDs before building group memberships', () => {
    const { bookmarks, bookmarkGroups } = parseBookmarkImport({
      bookmarks: [{ host: 'one' }, { host: 'two' }, { host: 'old', _id: 'old' }, { id: 42 }],
      bookmarkGroups: [{ _id: 'group', bookmarkIds: ['old'] }]
    })
    assert.ok(bookmarks[0].id && bookmarks[1].id)
    assert.notEqual(bookmarks[0].id, bookmarks[1].id)
    assert.deepEqual(bookmarks[2], { host: 'old', id: 'old' })
    assert.equal(bookmarks[3].id, 42)
    assert.deepEqual(bookmarkGroups, [{ id: 'group', bookmarkIds: ['old'] }])
  })

  test('rejects duplicate normalized IDs unless the importer merges by ID', async () => {
    const { normalizeImportIds } = await import('../../client/common/validate-import-ids.ts')
    const rows = [{ _id: 'same' }, { id: 'same' }]
    for (const name of ['quickCommands', 'triggers', 'bookmarks']) {
      assert.throws(() => normalizeImportIds(rows, name), /Duplicate/)
    }
    assert.deepEqual(parseBookmarkImport(rows).bookmarks, [{ id: 'same' }, { id: 'same' }])
  })

  test('an object that is not bookmarks is reported instead of importing nothing', () => {
    assert.throws(() => parseBookmarkImport({}), /Unsupported bookmarks file/)
    assert.throws(() => parseBookmarkImport({ config: {} }), /Unsupported bookmarks file/)
    // an empty wrapper is a container, not a bookmark, and imports nothing
    assert.deepStrictEqual(
      parseBookmarkImport({ bookmarks: [] }),
      { bookmarks: [], bookmarkGroups: [] }
    )
  })

  test('a non-object payload is reported', () => {
    assert.throws(() => parseBookmarkImport('bookmarks.json'), /Unsupported bookmarks file/)
    assert.throws(() => parseBookmarkImport(null), /Unsupported bookmarks file/)
    assert.throws(() => parseBookmarkImport(42), /Unsupported bookmarks file/)
  })
})
