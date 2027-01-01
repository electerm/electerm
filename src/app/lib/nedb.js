/**
 * nedb api wrapper
 * Accepts appPath and defaultUserName as parameters to avoid electron dependency
 */

const { resolve } = require('path')
const fs = require('fs')
const Datastore = require('@electerm/nedb')

// Tables whose stored data values should be encrypted at rest
const ENC_TABLES = new Set(['bookmarks', 'profiles', 'data', 'history', 'terminalCommandHistory', 'aiChatHistory', 'aiConfigs'])

// Within the 'data' table, only this specific record is encrypted
const DATA_ENC_ID = 'userConfig'

// Prefix added to stored strings to mark them as encrypted
const ENC_PREFIX = 'enc:'

// NeDB datafiles are append-only: rewriting a doc keeps the old copy in
// the file, so it grows forever without compaction. Compact each table
// after this many write ops to reclaim the space.
const COMPACT_EVERY_N_WRITES = 10

// @electerm/nedb 2.0.0 replays its append log into a plain object keyed by
// _id. Numeric 42 and string "42" would overwrite each other on restart.
// Give replay (including deletion markers) typed keys, then restore the
// original IDs before NeDB builds its indexes or compacts the file.
function preserveNumericIds (persistence) {
  const replay = persistence.treatRawData
  persistence.treatRawData = raw => {
    if (!/"_id"\s*:\s*-?\d/.test(raw)) return replay.call(persistence, raw)
    const result = replay.call({
      ...persistence,
      beforeDeserialization (line) {
        const doc = JSON.parse(line)
        if (!doc._id) return line
        doc._id = JSON.stringify(doc._id)
        return JSON.stringify(doc)
      }
    }, raw)
    for (const doc of result.data) doc._id = JSON.parse(doc._id)
    return result
  }
}

function createDb (appPath, defaultUserName, { enc, dec } = {}) {
  const db = {}
  const writeCounts = {}

  // count a successful write op; fire a compaction every N writes.
  // compactDatafile runs through the executor queue so it never races
  // with pending writes
  const countWrite = dbName => {
    writeCounts[dbName] = (writeCounts[dbName] || 0) + 1
    if (writeCounts[dbName] < COMPACT_EVERY_N_WRITES) {
      return
    }
    writeCounts[dbName] = 0
    try {
      db[dbName].persistence.compactDatafile()
    } catch (err) {
      // compaction failure is not fatal, writes still landed
    }
  }

  const appDataPath = process.env.DATA_PATH || resolve(appPath, 'electerm')

  if (!fs.existsSync(appDataPath)) {
    fs.mkdirSync(appDataPath, { recursive: true })
  }

  const reso = (name) => {
    return resolve(appDataPath, 'users', defaultUserName, `electerm.${name}.nedb`)
  }
  const tables = [
    'bookmarks',
    'bookmarkGroups',
    'addressBookmarks',
    'addressBookmarksLocal',
    'terminalThemes',
    'lastStates',
    'data',
    'quickCommands',
    'log',
    'dbUpgradeLog',
    'profiles',
    'workspaces',
    'triggers',
    'history',
    'terminalCommandHistory',
    'aiChatHistory',
    'aiConfigs',
    'autoRunWidgets'
  ]

  tables.forEach(table => {
    const store = new Datastore({ filename: reso(table) })
    preserveNumericIds(store.persistence)
    db[table] = store
  })

  // Every load compacts a file and waits for disk flushes. Give preferences
  // and window placement the first turn, then overlap the remaining files
  // with backend and window creation. NeDB queues reads until load completes.
  const first = ['data', 'lastStates']
  let pending = first.length
  function loaded (err) {
    if (err) throw err
  }
  for (const name of first) {
    db[name].loadDatabase(err => {
      loaded(err)
      if (--pending) return
      for (const table of tables) {
        if (!first.includes(table)) db[table].loadDatabase(loaded)
      }
    })
  }

  /**
   * Encrypt a plain JSON string for storage.
   * Returns the original string when encryption is not configured.
   */
  function encryptData (jsonStr) {
    if (!enc) return jsonStr
    return ENC_PREFIX + enc(jsonStr)
  }

  /**
   * Decrypt a stored string back to plain JSON.
   * Returns the original string when decryption is not configured or the
   * value was stored without encryption.
   */
  function decryptData (stored) {
    if (!dec || !stored) return stored
    if (!stored.startsWith(ENC_PREFIX)) return stored
    return dec(stored.slice(ENC_PREFIX.length))
  }

  /**
   * Returns true when a specific document in a specific table should be
   * encrypted. The 'data' table is selective: only _id === 'userConfig'.
   */
  function needsEnc (dbName, id) {
    if (!enc) return false
    if (dbName === 'data') return id === DATA_ENC_ID
    return ENC_TABLES.has(dbName)
  }

  /**
   * Wrap a result document by decrypting its `data` field when needed.
   * nedb stores the full document object directly, so we JSON-parse the
   * serialised data field that was encrypted during writes.
   */
  function decryptDoc (dbName, doc) {
    if (!dec || !doc || !needsEnc(dbName, doc._id)) return doc
    if (!doc._encdata) return doc
    try {
      const plain = decryptData(doc._encdata)
      const parsed = JSON.parse(plain)
      const { _encdata: _, ...rest } = doc
      return { ...rest, ...parsed }
    } catch (e) {
      return doc
    }
  }

  /**
   * Wrap a document for storage by encrypting its payload when needed.
   */
  function encryptDoc (dbName, doc) {
    if (!needsEnc(dbName, doc._id)) return doc
    const { _id, ...payload } = doc
    const jsonStr = JSON.stringify(payload)
    const encrypted = encryptData(jsonStr)
    return _id !== undefined ? { _id, _encdata: encrypted } : { _encdata: encrypted }
  }

  const dbAction = (dbName, op, ...args) => {
    if (op === 'compactDatafile') {
      db[dbName].persistence.compactDatafile()
      return
    }
    const p = new Promise((resolve, reject) => {
      if (op === 'find') {
        db[dbName][op](...args, (err, results) => {
          if (err) return reject(err)
          resolve((results || []).map(doc => decryptDoc(dbName, doc)))
        })
      } else if (op === 'findOne') {
        db[dbName][op](...args, (err, result) => {
          if (err) return reject(err)
          resolve(decryptDoc(dbName, result))
        })
      } else if (op === 'insert') {
        const original = args[0]
        const toInsert = Array.isArray(original)
          ? original.map(d => encryptDoc(dbName, d))
          : encryptDoc(dbName, original)
        db[dbName][op](toInsert, (err, inserted) => {
          if (err) {
            // Handle unique constraint violation by falling back to update,
            // matching SQLite's INSERT OR REPLACE behavior
            if (err.errorType === 'uniqueViolated') {
              const items = Array.isArray(toInsert) ? toInsert : [toInsert]
              const origItems = Array.isArray(original) ? original : [original]
              let pending = items.length
              const results = []
              items.forEach((item, i) => {
                db[dbName].update({ _id: item._id }, item, { upsert: true }, (uErr) => {
                  if (uErr) {
                    return reject(uErr)
                  }
                  results[i] = { ...origItems[i], _id: item._id }
                  if (--pending === 0) {
                    resolve(Array.isArray(original) ? results : results[0])
                  }
                })
              })
              return
            }
            return reject(err)
          }
          // Return documents with original (unencrypted) fields + _id
          if (Array.isArray(original)) {
            const origArr = Array.isArray(inserted) ? inserted : [inserted]
            resolve(origArr.map((ins, i) => ({ ...original[i], _id: ins._id })))
          } else {
            resolve({ ...original, _id: inserted._id })
          }
        })
      } else if (op === 'update') {
        const [query, updateObj, options] = args
        const qid = query._id || query.id
        if (needsEnc(dbName, qid)) {
          const newData = updateObj.$set || updateObj
          const { _id: _ignored, ...payload } = newData
          const encDoc = encryptDoc(dbName, { _id: qid, ...payload })
          const finalUpdate = updateObj.$set ? { $set: encDoc } : encDoc
          db[dbName][op](query, finalUpdate, options || {}, (err, result) => {
            if (err) return reject(err)
            resolve(result)
          })
        } else {
          db[dbName][op](...args, (err, result) => {
            if (err) return reject(err)
            resolve(result)
          })
        }
      } else {
        db[dbName][op](...args, (err, result) => {
          if (err) return reject(err)
          resolve(result)
        })
      }
    })
    if (op === 'insert' || op === 'update' || op === 'remove') {
      return p.then(res => {
        countWrite(dbName)
        return res
      })
    }
    return p
  }

  return {
    dbAction,
    tables
  }
}

module.exports = {
  createDb
}
