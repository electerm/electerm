import uid from './uid.ts'
import type { DataId, Identified } from './bookmark-types'

export interface ImportRow {
  id?: DataId | null
  _id?: DataId | null
}

type NormalizedRow<Rows> = Identified & (
  Rows extends readonly (infer T extends object)[] ? Omit<T, 'id' | '_id'> : Record<string, unknown>
)

// A single unbindable ID rolls back the entire SQLite insert.
export function validateImportIds (rows: unknown, name: string): asserts rows is ImportRow[] {
  if (!Array.isArray(rows)) throw new Error(`Expected an array of ${name}`)
  for (let i = 0; i < rows.length; i++) {
    const row: Record<string, unknown> = rows[i]
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`Invalid ${name}[${i}]`)
    for (const key of ['id', '_id']) {
      const id = row[key]
      // The profile writer rejects numeric zero. Generating an ID for it
      // would leave every existing group reference pointing at zero.
      if (id != null && typeof id !== 'string' && (!Number.isFinite(id) || id === 0)) {
        throw new Error(`Invalid ${name}[${i}].${key}: expected a string or nonzero number`)
      }
    }
    if (row.id && row._id && row.id !== row._id) throw new Error(`Inconsistent ${name}[${i}] ID`)
  }
}

// Assign IDs before diffing or building category memberships. Both the
// watcher and the database must see the same ID, including on later edits.
export function normalizeImportIds<Rows> (rows: Rows, name: string, { mergeDuplicates = false } = {}) {
  validateImportIds(rows, name)
  const seen = new Set<DataId>()
  return rows.map(({ _id, ...item }) => {
    item.id = item.id || _id || uid()
    if (!mergeDuplicates && seen.has(item.id)) throw new Error('Duplicate ' + name + ' ID')
    seen.add(item.id)
    return item as NormalizedRow<Rows>
  })
}
