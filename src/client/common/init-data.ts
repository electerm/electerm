/**
 * Pure transforms for the batched startup DB read.
 *
 * No `window` / React here on purpose: unit-ci loads this module directly, and
 * the main process sends plain rows that still need the renderer-side password
 * decoding and display-order sorting.
 */

import { decObj } from './pass-enc.ts'
import type { DataId, Identified } from './bookmark-types'
import type { DbName } from './db-names'
import type { StoreState } from '../store/init-state'
import type { ClientStore } from '../store/store'

export interface StoredRow {
  _id: DataId
  id?: DataId
  password?: string
  passwordEncrypted?: boolean
}

// A supplied id wins the spread, even if undefined. Decoding can change
// the password and remove the legacy flag.
export type Item<Row extends StoredRow> = Row extends StoredRow
  ? Omit<Row, keyof StoredRow> & Pick<StoredRow, 'password' | 'passwordEncrypted'> & {
      id: 'id' extends keyof Row ? DataId | Row['id'] : DataId
    }
  : never

export interface InitTable {
  rows?: readonly StoredRow[] | null
  order?: readonly DataId[] | null
}

export interface InitPayload<Tables> {
  tables?: Tables | null
  lastDataUpdateTime?: number | null
}

type TableItems<Table> = Table extends { rows: readonly (infer Row extends StoredRow)[] } ? Item<Row>[] : Item<StoredRow>[]

type InitFields<Tables, Name extends string> = { lastDataUpdateTime: number } & {
  [K in keyof Tables & Name]?: TableItems<Tables[K]> | ('lastDataUpdateTime' extends K ? number : never)
}

/**
 * Turn raw db rows into store items, then apply the saved display order.
 * Same shape `find()` used to produce, including `_id` -> `id` and decObj.
 */
export function toItems<Row extends StoredRow> (rows?: readonly Row[] | null, order?: readonly DataId[] | null) {
  const items = (rows || []).map(row => {
    const { _id, ...rest } = row
    return {
      id: _id,
      ...decObj(rest)
    } as Item<Row>
  })
  if (order && order.length) {
    // index map instead of findIndex inside the comparator:
    // comparator sort is O(n²) with findIndex, O(n log n) with a map
    const orderMap = new Map<DataId | undefined, number>(order.map((id, i) => [id, i]))
    items.sort((a, b) =>
      (orderMap.get(a.id) ?? -1) -
      (orderMap.get(b.id) ?? -1)
    )
  }
  return items
}

/**
 * Build the fields initData assigns to the store.
 *
 * Returns null when the payload is missing or incomplete, so the caller can
 * fall back to per-table reads instead of assigning a half-empty store (a
 * stale main-process bundle answers an unknown IPC name with `undefined`).
 */
export function buildInitData<Tables extends Partial<Record<string, InitTable | null>>, Name extends string> (
  payload: InitPayload<Tables> | null | undefined,
  names: readonly Name[]
) {
  const tables = payload && payload.tables
  if (!tables) {
    return null
  }
  const ext: Record<string, Item<StoredRow>[] | number> = {}
  for (const name of names) {
    const table = tables[name]
    if (!table || !Array.isArray(table.rows)) {
      return null
    }
    ext[name] = toItems(table.rows, table.order)
  }
  ext.lastDataUpdateTime = payload.lastDataUpdateTime || 0
  return ext as InitFields<Tables, Name>
}

// The serialized bookmarkGroups placeholder is gone by the time the
// watchers start. Keep the live arrays so Manate can track edits in place.
export function profileRows<K extends DbName> (store: ClientStore, name: K) {
  return store.getItems(name) as Extract<StoreState[K][number], Identified>[]
}
