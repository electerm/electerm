import type { DataId, Identified } from '../common/bookmark-types'
import type { SyncType } from '../common/constants/sync'
import type { DbName } from '../common/db-names'
import type { StartupTables } from './database'
import type { StoreConfig } from './platform'

export type ProfileRead = [name: 'config', data: Partial<StoreConfig>] | [name: DbName, data: StartupTables]
export type ProfileName = ProfileRead[0]
export type ProfileSnapshot = ProfileRead[1]
export type ProfileTables = Partial<Record<DbName, Identified[]>>

export interface ProfileRowsChange {
  added: Identified[]
  removed: Identified[]
  updates: [before: Identified, after: Identified][]
  order: { before: DataId[], after: DataId[] } | null
  skipExisting?: boolean
  overwrite?: boolean
}

export interface ProfileConfigChange {
  patch: Partial<StoreConfig>
  shortcutChecks?: { binding: string, keys: string[], defaults: string[] }[]
  syncProviders?: SyncType[]
}

export type ProfileCommit =
  | [name: DbName, change: ProfileRowsChange & { migrate?: never }]
  | [name: 'addressBookmarksLocal', change: ProfileRowsChange & { migrate: true }]
  | [name: 'config', change: ProfileConfigChange]

export interface ProfileResult {
  changed: boolean
  refresh?: boolean
  shortcutConflict?: StoreConfig['shortcuts']
}
