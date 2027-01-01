import type { InitPayload, InitTable, StoredRow } from '../common/init-data'
import type { DbName } from '../common/db-names'
import type { DataId } from '../common/bookmark-types'

export type StartupTables = InitPayload<Partial<Record<DbName, InitTable | null>>>
export type Row = StoredRow & Record<string, unknown>

export type DatabaseCall =
  | [table: DbName | 'data', operation: 'findOne', query: { _id: DataId }]
  | [table: DbName, operation: 'find', query: object]
  | [table: DbName, operation: 'insert', records: StoredRow[]]
  | [table: DbName, operation: 'remove', query: { _id?: DataId }, options: { multi: boolean }]
  | [table: DbName | 'data', operation: 'update', query: { _id: DataId }, change: { $set: unknown }, options: { upsert: boolean }]

export type DatabaseResult<Call extends DatabaseCall> =
  Call[1] extends 'findOne' ? Row | null
    : Call[1] extends 'find' ? Row[] : unknown

export interface Attachment {
  name: string
  size: number
  truncated?: boolean
  dataUrl?: string
  tempImage?: string
  imageFile?: string
  imageType?: string
  imageKey?: string
}

export interface ChatImageTurn {
  id: string
  chatSessionId: string
  attachments: readonly Attachment[]
}
