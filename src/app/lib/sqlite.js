/**
 * sqlite api wrapper
 * Updated to use two database files: one for 'data' table, one for others
 * Accepts appPath and defaultUserName as parameters to avoid electron dependency
 */

const { resolve } = require('path')
const fs = require('fs')
const uid = require('../common/uid')
const { DatabaseSync } = require('node:sqlite')

// Tables whose stored data values should be encrypted at rest
const ENC_TABLES = new Set(['bookmarks', 'profiles', 'data', 'history', 'terminalCommandHistory', 'aiChatHistory', 'aiConfigs'])

// Within the 'data' table, only this specific record is encrypted
const DATA_ENC_ID = 'userConfig'

// Prefix added to stored strings to mark them as encrypted
const ENC_PREFIX = 'enc:'

// A TEXT key coerces the number 42 to "42.0". Store legacy numbers as BLOBs
// so they remain distinct from every string ID already in the database.
function bindId (id) {
  return Number.isFinite(id) ? Buffer.from(String(id)) : id
}

function createDb (appPath, defaultUserName, { enc, dec } = {}) {
  const appDataPath = process.env.DATA_PATH || resolve(appPath, 'electerm')

  if (!fs.existsSync(appDataPath)) {
    fs.mkdirSync(appDataPath, { recursive: true })
  }

  // Define database folder and paths for two database files
  const dbFolder = resolve(appDataPath, 'users', defaultUserName)
  const mainDbPath = resolve(dbFolder, 'electerm.db')
  const dataDbPath = resolve(dbFolder, 'electerm_data.db')

  // Ensure parent directory exists
  if (!fs.existsSync(dbFolder)) {
    fs.mkdirSync(dbFolder, { recursive: true })
  }
  // Create two database instances
  const mainDb = new DatabaseSync(mainDbPath)
  const dataDb = new DatabaseSync(dataDbPath)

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

  // A fresh profile should pay for one schema commit per database instead
  // of a separate disk flush for every table. Existing tables are untouched.
  try {
    dataDb.exec('CREATE TABLE IF NOT EXISTS data (_id TEXT PRIMARY KEY, data TEXT)')
    mainDb.exec('BEGIN')
    for (const table of tables) {
      if (table !== 'data') mainDb.exec(`CREATE TABLE IF NOT EXISTS \`${table}\` (_id TEXT PRIMARY KEY, data TEXT)`)
    }
    mainDb.exec('COMMIT')
  } catch (err) {
    // Closing rolls back a partially created schema and releases both files.
    mainDb.close()
    dataDb.close()
    throw err
  }

  // Helper function to get the appropriate database for a table
  function getDatabase (dbName) {
    return dbName === 'data' ? dataDb : mainDb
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

  function shouldEncForRow (dbName, id) {
    if (dbName === 'data') return id === DATA_ENC_ID
    return ENC_TABLES.has(dbName)
  }

  function toDoc (row, dbName) {
    if (!row) return null
    const id = row._id instanceof Uint8Array ? Number(Buffer.from(row._id).toString()) : row._id
    const shouldDec = dec && shouldEncForRow(dbName, id)
    const raw = shouldDec ? decryptData(row.data) : row.data
    let r = {}
    try {
      r = JSON.parse(raw || '{}')
    } catch (e) {
      console.error(`Error parsing JSON for row ${id}:`, e.message)
    }
    return {
      ...r,
      _id: id
    }
  }

  function toRow (doc, dbName) {
    const _id = doc._id || doc.id || uid()
    const copy = { ...doc }
    delete copy._id
    delete copy.id
    const jsonStr = JSON.stringify(copy)
    return {
      _id,
      data: enc && shouldEncForRow(dbName, _id) ? encryptData(jsonStr) : jsonStr
    }
  }

  function prepareInsert (dbName) {
    return getDatabase(dbName).prepare(`INSERT OR REPLACE INTO \`${dbName}\` (_id, data) VALUES (?, ?)`)
  }

  function importNedbRecord (dbName, doc) {
    if (!tables.includes(dbName)) throw new Error(`Unknown table ${dbName}`)
    const id = doc._id || doc.id
    // The adapters use the same ciphertext format. Keep the original payload
    // when upgrading an encrypted NeDB row, including AI keys and userConfig.
    const encrypted = shouldEncForRow(dbName, id) && typeof doc._encdata === 'string' && doc._encdata.startsWith(ENC_PREFIX)
    const row = encrypted ? { _id: id, data: doc._encdata } : toRow(doc, dbName)
    prepareInsert(dbName).run(bindId(row._id), row.data)
  }

  async function dbAction (dbName, op, ...args) {
    if (op === 'compactDatafile') {
      return
    }
    if (!tables.includes(dbName)) {
      return console.error(`Table ${dbName} does not exist`)
    }

    // Get the appropriate database for this table
    const db = getDatabase(dbName)

    if (op === 'find') {
      const sql = `SELECT * FROM \`${dbName}\``
      const stmt = db.prepare(sql)
      const rows = stmt.all()
      return (rows || []).map(row => toDoc(row, dbName)).filter(Boolean)
    } else if (op === 'findOne') {
      const query = args[0] || {}
      const sql = `SELECT * FROM \`${dbName}\` WHERE _id = ? LIMIT 1`
      const stmt = db.prepare(sql)
      const row = stmt.get(bindId(query._id))
      return toDoc(row, dbName)
    } else if (op === 'insert') {
      const inserts = Array.isArray(args[0]) ? args[0] : [args[0]]
      const inserted = []
      const stmt = prepareInsert(dbName)
      // The main process writes synchronously. Commit a batch once instead
      // of waiting for a separate disk flush for every imported bookmark.
      const batch = inserts.length > 1
      if (batch) db.exec('BEGIN')
      try {
        for (const doc of inserts) {
          const { _id, data } = toRow(doc, dbName)
          stmt.run(bindId(_id), data)
          inserted.push({ ...doc, _id })
        }
        if (batch) db.exec('COMMIT')
      } catch (err) {
        if (batch && db.isTransaction !== false) db.exec('ROLLBACK')
        throw err
      }
      return Array.isArray(args[0]) ? inserted : inserted[0]
    } else if (op === 'remove') {
      const query = args[0] || {}
      const sql = `DELETE FROM \`${dbName}\` WHERE _id = ?`
      const stmt = db.prepare(sql)
      const res = stmt.run(bindId(query._id))
      return res.changes
    } else if (op === 'update') {
      const query = args[0]
      const updateObj = args[1]
      const options = args[2] || {}
      const { upsert = false } = options
      const qid = query._id || query.id
      const newData = updateObj.$set || updateObj
      const { _id, data } = toRow({
        _id: qid,
        ...newData
      }, dbName)
      let stmt
      let res
      if (upsert) {
        stmt = db.prepare(`REPLACE INTO \`${dbName}\` (_id, data) VALUES (?, ?)`)
        res = stmt.run(bindId(_id), data)
      } else {
        stmt = db.prepare(`UPDATE \`${dbName}\` SET data = ? WHERE _id = ?`)
        res = stmt.run(data, bindId(qid))
      }
      return res.changes
    }
  }

  return {
    dbAction,
    importNedbRecord,
    close () {
      mainDb.close()
      dataDb.close()
    },
    tables
  }
}

module.exports = {
  createDb
}
