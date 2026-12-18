const { isDeepStrictEqual } = require('node:util')
const { dec } = require('../common/pass-enc')

// Compare decrypted rows by their database keys. SQLite returns numeric keys
// as text and neither adapter persists undefined fields.
async function verify (dbAction, table, rows) {
  const keys = new Set()
  for (const { id, _id, ...expected } of rows) {
    if (!id || (typeof id !== 'string' && !Number.isFinite(id)) || (_id && _id !== id)) {
      throw new Error('Invalid bookmark or category ID')
    }
    const saved = await dbAction(table, 'findOne', { _id: id })
    if (!saved || keys.has(saved._id)) throw new Error('Missing or duplicate bookmark or category')
    keys.add(saved._id)
    const { _id: key, id: ignored, ...actual } = saved
    // Startup decodes legacy passwords in memory without rewriting the row.
    if (actual.passwordEncrypted && actual.password && !expected.passwordEncrypted) {
      actual.password = dec(actual.password)
      delete actual.passwordEncrypted
    }
    if (!isDeepStrictEqual(actual, expected)) {
      throw new Error('Saved bookmarks or categories changed. Reload and review before deleting.')
    }
  }
  return keys
}

async function deleteReviewed (dbAction, { bookmarks, groups }) {
  await verify(dbAction, 'bookmarks', bookmarks)
  const reviewedGroups = await verify(dbAction, 'bookmarkGroups', groups)
  const ids = new Set(bookmarks.map(b => b.id))
  // Another window may have added a reference without editing any reviewed row.
  const savedGroups = await dbAction('bookmarkGroups', 'find', {})
  if (savedGroups.some(g => !reviewedGroups.has(g._id) && g.bookmarkIds?.some(id => ids.has(id)))) {
    throw new Error('Bookmark category membership changed. Reload and review before deleting.')
  }
  for (const { id, _id, ...group } of groups) {
    group.bookmarkIds = group.bookmarkIds.filter(key => !ids.has(key))
    const changed = await dbAction('bookmarkGroups', 'update', { _id: id }, { $set: group })
    if (changed !== 1) throw new Error('Could not update bookmark category')
  }
  for (const id of ids) {
    const removed = await dbAction('bookmarks', 'remove', { _id: id })
    if (removed !== 1) throw new Error('Could not delete bookmark')
  }
  return { deleted: ids.size }
}

// Keep other windows out of the compare/write interval, including on legacy
// NeDB where the two collections have separate asynchronous executors.
function withBookmarkDeletion (dbAction, sqlite) {
  let pending
  async function dispatch (table, op, ...args) {
    if (pending) return pending.then(() => dispatch(table, op, ...args))
    if (table !== 'bookmarks' || op !== 'deleteReviewed') return dbAction(table, op, ...args)
    sqlite?.exec('BEGIN IMMEDIATE')
    try {
      const result = deleteReviewed(dbAction, args[0])
      pending = result.catch(() => {})
      const counts = await result
      sqlite?.exec('COMMIT')
      return counts
    } catch (err) {
      sqlite?.exec('ROLLBACK')
      throw err
    } finally {
      pending = null
    }
  }
  return dispatch
}

module.exports = { withBookmarkDeletion }
