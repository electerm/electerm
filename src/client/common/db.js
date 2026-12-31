/**
 * db common methods
 */

import {
  settingMap
} from '../common/constants'
import { without, isArray } from 'lodash-es'
import handleError from './error-handler'
import generate from './uid'
import safeParse from './to-simple-obj'
import { decObj } from './pass-enc'
import { buildInitData } from './init-data'

/**
 * db action, never direct use it
 * @param  {...any} args
 */
const dbAction = (...args) => {
  return window.pre.runGlobalAsync('dbAction', ...args)
    .catch(handleError)
}

/**
 * standalone db names
 */
export const dbNames = [
  ...without(
    Object.keys(settingMap),
    settingMap.setting,
    settingMap.widgets
  ),
  'history',
  'terminalCommandHistory',
  'aiChatHistory',
  'autoRunWidgets'
]
export const dbNamesForSync = [
  ...without(
    Object.keys(settingMap),
    settingMap.setting,
    settingMap.widgets
  )
]

export const dbNamesForWatch = [
  ...dbNamesForSync,
  'history',
  'terminalCommandHistory',
  'aiChatHistory',
  'autoRunWidgets'
]

// The main process commits the initial row and its image files together,
// before the renderer publishes the turn. Count that row in the next diff,
// even if it was deleted or pruned before the debounced watcher saw it.
const savedChatImageTurns = new Map()

export async function saveChatImageTurn (entry) {
  const { id, ...row } = entry
  const saved = await window.pre.runGlobalAsync('saveAIChatImageTurn', { _id: id, ...row })
  if (!saved) throw new Error('Could not save chat images')
  const turn = { ...entry, attachments: saved.attachments }
  // Keep the baseline separate from the turn Manate wraps in the store.
  // The next history update sends both versions through Electron IPC.
  savedChatImageTurns.set(id, safeParse(turn))
  return turn
}

export function chatHistoryBaseline (previous) {
  if (!savedChatImageTurns.size) return previous
  const baseline = [...(previous || []), ...savedChatImageTurns.values()]
  savedChatImageTurns.clear()
  return baseline
}

/**
 * db insert
 * @param {string} dbName
 * @param {object or array} inst
 */
export function insert (dbName, inst) {
  let arr = isArray(inst) ? inst : [inst]
  arr = arr.map(obj => {
    const { id, _id, ...rest } = obj
    return {
      _id: _id || id || generate(),
      ...rest
    }
  })
  return dbAction(dbName, 'insert', safeParse(arr))
}

/**
 * db delete
 * @param {string} dbName
 * @param {string} id
 */
export async function remove (dbName, id) {
  const q = id
    ? {
        _id: id
      }
    : {}
  const multi = !id
  await dbAction(dbName, 'remove', q, { multi })
}

/**
 * upsert single data in db
 * @param {string} _id
 * @param {any} value
 * @param {string} db default is 'data'
 */
export function update (_id, value, db = 'data', upsert = true) {
  const updates = dbNames.includes(db)
    ? {
        $set: value
      }
    : {
        $set: {
          value
        }
      }
  return dbAction(db, 'update', {
    _id
  }, safeParse(updates), {
    upsert
  })
}

/**
 * get doc from db
 * @param {string} dbName
 * @param {string} id
 * @return any
 */
export async function findOne (dbName, id) {
  const res = await dbAction(dbName, 'findOne', {
    _id: id
  })
  if (!res) {
    return res
  }
  const { _id, ...rest } = res
  return {
    id: _id,
    ...decObj(rest)
  }
}

/**
 * get all data as array from databse
 * @param {string} dbName
 */
export async function find (dbName) {
  const res = await dbAction(dbName, 'find', {}) || []
  return res.map(r => {
    const { _id, ...rest } = r
    return {
      id: _id,
      ...decObj(rest)
    }
  })
}

/**
 * get value from database: data
 * @param {string} name
 * @return any
 */
export async function getData (name) {
  const res = await dbAction('data', 'findOne', {
    _id: name
  })
  return res ? res.value : undefined
}

/**
 * Load every startup table in a single IPC round trip.
 *
 * The main process owns the DB. Reading each table and its `:order` record
 * separately meant 2 * dbNames + 1 round trips (25 today) before the store
 * could be populated, each with its own structured clone. `loadInitData`
 * walks the same tables in the main process and sends one payload back.
 *
 * Returns plain arrays. The JSON.stringify/JSON.parse pair that used to sit
 * between fetchInitData and initData was a leftover from when initData kept
 * `ext['_' + name]` as a serialized snapshot for the sync diff (removed in
 * 61594d0f); ipcRenderer.invoke already deep-clones, so it only cost two
 * extra full passes over every table.
 *
 * Falls back to per-table reads when the main process comes from an older
 * build (an unknown IPC name resolves to `undefined`) or the batch rejects.
 * That keeps a mismatched renderer/app bundle pair bootable, and a corrupt
 * table still reaches `handleError` through the original path.
 *
 * @param {Array<string>} names
 * @returns {Promise<Object>} fields to assign to the store
 */
export async function fetchInitDataAll (names = dbNames) {
  const payload = await window.pre.runGlobalAsync('loadInitData', names)
    .catch(() => null)
  const built = buildInitData(payload, names)
  if (built) {
    return built
  }
  const ext = {}
  await Promise.all(names.map(async name => {
    ext[name] = await fetchInitData(name)
  }))
  ext.lastDataUpdateTime = await getData('lastDataUpdateTime') || 0
  return ext
}

/**
 * Per-table fallback for fetchInitDataAll: get sorted data from db
 * @param {string} dbName
 */
export async function fetchInitData (dbName) {
  const [res, order] = await Promise.all([
    find(dbName),
    getData(`${dbName}:order`)
  ])
  if (order && order.length) {
    // index map instead of findIndex inside the comparator:
    // comparator sort is O(n²) with findIndex, O(n log n) with a map
    const orderMap = new Map(order.map((id, i) => [id, i]))
    res.sort((a, b) =>
      (orderMap.get(a.id) ?? -1) -
      (orderMap.get(b.id) ?? -1)
    )
  }
  return res
}
