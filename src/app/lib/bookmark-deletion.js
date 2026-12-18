const { isDeepStrictEqual } = require('node:util')
const { dec } = require('../common/pass-enc')
const orderKey = 'bookmarks:order'

// Compare decrypted rows by their database keys. SQLite returns numeric keys
// as text and neither adapter persists undefined fields.
async function verify (dbAction, table, rows) {
  const originals = new Map()
  for (const { id, _id, ...expected } of rows) {
    if (!id || (typeof id !== 'string' && !Number.isFinite(id)) || (_id && _id !== id)) {
      throw new Error('Invalid bookmark or category ID')
    }
    const saved = await dbAction(table, 'findOne', { _id: id })
    if (!saved || originals.has(saved._id)) throw new Error('Missing or duplicate bookmark or category')
    originals.set(saved._id, saved)
    const { _id: key, id: ignored, ...actual } = saved
    // On decode failure SQLite returns only the key, NeDB the encrypted
    // payload. Neither is evidence of a local terminal bookmark.
    if (!Object.keys(actual).length || Object.hasOwn(actual, '_encdata')) {
      throw new Error('Cannot delete an unreadable bookmark or category')
    }
    // Startup decodes legacy passwords in memory without rewriting the row.
    if (actual.passwordEncrypted && actual.password && !expected.passwordEncrypted) {
      actual.password = dec(actual.password)
      delete actual.passwordEncrypted
    }
    if (!isDeepStrictEqual(actual, expected)) {
      throw new Error('Saved bookmarks or categories changed. Reload and review before deleting.')
    }
  }
  return originals
}

async function deleteReviewed (dbAction, { bookmarks, groups }, sqlite) {
  const originals = await verify(dbAction, 'bookmarks', bookmarks)
  const reviewedGroups = await verify(dbAction, 'bookmarkGroups', groups)
  const ids = new Set(bookmarks.map(b => b.id))
  // Another window may have added a reference without editing any reviewed row.
  const savedGroups = await dbAction('bookmarkGroups', 'find', {})
  const textKey = sqlite?.prepare('SELECT CAST(? AS TEXT) AS id')
  for (const group of savedGroups) {
    for (const id of group.bookmarkIds || []) {
      const key = textKey && typeof id === 'number' ? textKey.get(id).id : id
      if (originals.has(key) && (!ids.has(id) || !reviewedGroups.has(group._id))) {
        throw new Error('Bookmark category membership changed. Reload and review before deleting.')
      }
    }
  }
  let previousOrder
  try {
    for (const { id, _id, ...group } of groups) {
      group.bookmarkIds = group.bookmarkIds.filter(key => !ids.has(key))
      const changed = await dbAction('bookmarkGroups', 'update', { _id: id }, { $set: group })
      if (changed !== 1) throw new Error('Could not update bookmark category')
    }
    for (const id of ids) {
      const removed = await dbAction('bookmarks', 'remove', { _id: id })
      if (removed !== 1) throw new Error('Could not delete bookmark')
    }
    // Prune the latest saved order while other windows' reorders are queued.
    const query = { _id: orderKey }
    const order = await dbAction('data', 'findOne', query)
    if (Array.isArray(order?.value)) {
      const value = order.value.filter(id => !ids.has(id))
      if (sqlite) {
        sqlite.prepare("UPDATE settings.data SET data = json_set(data, '$.value', json(?)) WHERE _id = ?")
          .run(JSON.stringify(value), orderKey)
      } else {
        // NeDB updates its in-memory index before persisting the write.
        previousOrder = order
        await dbAction('data', 'update', query, { $set: { value } })
      }
    }
  } catch (err) {
    // NeDB lacks transactions. Restore all affected rows before releasing the queue.
    if (!sqlite) {
      const restored = await Promise.allSettled([
        dbAction('bookmarks', 'insert', [...originals.values()]),
        reviewedGroups.size && dbAction('bookmarkGroups', 'insert', [...reviewedGroups.values()]),
        previousOrder && dbAction('data', 'insert', previousOrder)
      ])
      if (restored.some(r => r.status === 'rejected')) {
        throw new Error('Bookmark deletion failed and recovery was incomplete. Reload and check your bookmarks.')
      }
    }
    throw err
  }
  return { deleted: ids.size }
}

// Keep other windows out of the compare/write interval, including on legacy
// NeDB where the two collections have separate asynchronous executors.
function withBookmarkDeletion (dbAction, sqlite) {
  let pending
  async function commit (reviewed) {
    sqlite?.exec('BEGIN IMMEDIATE')
    try {
      const counts = await deleteReviewed(dbAction, reviewed, sqlite)
      sqlite?.exec('COMMIT')
      return counts
    } catch (err) {
      sqlite?.exec('ROLLBACK')
      throw err
    }
  }
  return function dispatch (table, op, ...args) {
    const deletion = table === 'bookmarks' && op === 'deleteReviewed'
    // SQLite normally completes writes synchronously. NeDB's insert can
    // enqueue a replacement on a later tick, so queue both collections.
    const bookmarkData = table === 'bookmarks' || table === 'bookmarkGroups' ||
      (table === 'data' && args[0]?._id === orderKey)
    if (sqlite ? !pending && !deletion : !bookmarkData) {
      return dbAction(table, op, ...args)
    }
    const run = () => deletion ? commit(args[0]) : dbAction(table, op, ...args)
    const result = (pending || Promise.resolve()).then(run)
    const release = () => {
      if (pending === tail) pending = null
    }
    const tail = result.then(release, release)
    pending = tail
    return result
  }
}

module.exports = { withBookmarkDeletion }
