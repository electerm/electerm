/**
 * db common methods
 */

import { isArray } from 'lodash-es'
import { dbNames, dbNamesForSync } from './db-names.ts'
import handleError from './error-handler'
import generate from './uid'
import safeParse from './to-simple-obj'
import { decObj } from './pass-enc'
import { buildInitData, type Item, type StoredRow } from './init-data'
import type { DataId } from './bookmark-types'
import type { DbName } from './db-names'
import type { Attachment, ChatImageTurn, DatabaseCall, DatabaseResult, Row, StartupTables } from '../types/database'

// The host dispatches these operations by name. A handled rejection returns undefined.
const dbAction = <Call extends DatabaseCall> (...args: Call) => {
  return window.pre.runGlobalAsync('dbAction', ...args)
    .catch(handleError) as Promise<DatabaseResult<Call> | undefined>
}

export { dbNames, dbNamesForSync }
export const dbNamesForWatch = [...dbNames]

// The main process commits the initial row and its image files together,
// before the renderer publishes the turn. Count that row in the next diff,
// even if it was deleted or pruned before the debounced watcher saw it.
const savedChatImageTurns = new Map<string, ChatImageTurn>()

export async function saveChatImageTurn<T extends ChatImageTurn> (entry: T) {
  const { id, ...row } = entry
  const saved = await window.pre.runGlobalAsync('saveAIChatImageTurn', { _id: id, ...row })
  if (!saved) throw new Error('Could not save chat images')
  const turn: Omit<T, 'attachments'> & { attachments: Attachment[] } = { ...entry, attachments: saved.attachments }
  // Keep the baseline separate from the turn Manate wraps in the store.
  // The next history update sends both versions through Electron IPC.
  savedChatImageTurns.set(id, safeParse(turn))
  return turn
}

export function chatHistoryBaseline<T> (previous: readonly T[] | null | undefined) {
  if (!savedChatImageTurns.size) return previous
  const baseline = [...(previous || []), ...savedChatImageTurns.values()]
  savedChatImageTurns.clear()
  return baseline
}

// Exclude iterable batches from the individual row branch so TypeScript
// checks each member without requiring an index signature on row interfaces.
type NewRow<T extends object> = T & Partial<StoredRow> & { [Symbol.iterator]?: never }
export function insert<T extends object> (dbName: DbName, inst: NewRow<T> | NewRow<T>[]) {
  const rows: NewRow<T>[] = isArray(inst) ? inst : [inst]
  const arr = rows.map(obj => {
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
 */
export async function remove (dbName: DbName, id: DataId) {
  // Older JS callers can omit the ID to clear the collection. A watcher
  // passing a missing row ID must never be mistaken for such a request.
  const multi = arguments.length === 1
  if (!multi && id == null) return
  const q = multi ? {} : { _id: id }
  await dbAction(dbName, 'remove', q, { multi })
}

type DataValue<K extends string> =
  K extends 'lastDataUpdateTime' ? number : K extends `${DbName}:order` ? DataId[] : unknown

interface Update {
  <K extends string>(key: K, value: DataValue<NoInfer<K>>, db?: 'data', upsert?: boolean): Promise<unknown>
  <T extends object>(id: DataId, value: NewRow<T>, db: DbName, upsert?: boolean): Promise<unknown>
}

export const update: Update = function (_id: DataId, value: unknown, db: DbName | 'data' = 'data', upsert = true) {
  const updates = db === 'data' ? { $set: { value } } : { $set: value }
  return dbAction(db, 'update', {
    _id
  }, safeParse(updates), {
    upsert
  })
}

/**
 * get doc from db
 */
export async function findOne (dbName: DbName, id: DataId): Promise<Item<Row> | null | undefined> {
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
 * Get all rows in a collection.
 */
export async function find (dbName: DbName): Promise<Item<Row>[]> {
  const res = await dbAction(dbName, 'find', {}) || []
  return res.map(r => {
    const { _id, ...rest } = r
    return {
      id: _id,
      ...decObj(rest)
    }
  })
}

export async function getData<K extends string> (name: K) {
  const res = await dbAction('data', 'findOne', {
    _id: name
  })
  return res ? res.value as DataValue<K> : undefined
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
 */
export async function fetchInitDataAll (names: readonly DbName[] = dbNames, request?: Promise<StartupTables | undefined>) {
  const payload = await (request || window.pre.runGlobalAsync('loadInitData', names))
    .catch(() => null)
  const built = buildInitData(payload, names)
  if (built) {
    return built
  }
  const ext: Partial<Record<DbName, Awaited<ReturnType<typeof find>>>> & { lastDataUpdateTime?: number } = {}
  await Promise.all(names.map(async name => {
    ext[name] = await fetchInitData(name)
  }))
  ext.lastDataUpdateTime = await getData('lastDataUpdateTime') || 0
  return ext
}

/**
 * Per-table fallback for fetchInitDataAll: get sorted data from db
 */
export async function fetchInitData (dbName: DbName) {
  const [res, order] = await Promise.all([
    find(dbName),
    getData(`${dbName}:order`)
  ])
  if (order && order.length) {
    // index map instead of findIndex inside the comparator:
    // comparator sort is O(n²) with findIndex, O(n log n) with a map
    const orderMap = new Map<DataId | undefined, number>(order.map((id, i) => [id, i]))
    res.sort((a, b) =>
      (orderMap.get(a.id) ?? -1) -
      (orderMap.get(b.id) ?? -1)
    )
  }
  return res
}
