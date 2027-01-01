import type { SyncType } from '../common/constants/sync'
import type { DataId } from '../common/bookmark-types'
import type { DbName } from '../common/db-names'
import type { Dictionary, SyncHelpers } from './ipc'
import type { ClientEnvironment, ClientStore, HostApi, Preload } from './platform'
import type { FileOperations } from './filesystem'
import type { FileCallbacks } from '../services/filesystem/callbacks'

type PathHelpers = Pick<SyncHelpers, 'resolve' | 'join' | 'basename'>

type DbWatchers = Partial<Record<`watch${DbName}`, {
  start(): void
  stop(): void
  reseed?(): void
  skipExisting?: boolean
  overwriteIds?: ReadonlySet<DataId>
}>>

declare global {
  export interface Navigator {
    readonly keyboard?: EventTarget & {
      getLayoutMap(): Promise<ReadonlyMap<string, string>>
    }
    readonly windowControlsOverlay?: {
      getTitlebarAreaRect(): globalThis.DOMRect
    }
  }

  export interface Window extends DbWatchers, Partial<Record<`${SyncType}IsSyncing`, boolean>> {
    _mcpHandlerInitialized?: boolean
    onSyncAll?: boolean
    api?: HostApi
    migrating?: boolean
    initFolder?: string
    langMap?: Dictionary
    pre: Preload
    et: ClientEnvironment
    fs: Partial<FileOperations> & FileCallbacks & typeof import('../services/filesystem/encoding.ts')
    store: ClientStore
    worker?: globalThis.Worker
    wsFetch: typeof import('../common/fetch-from-server.ts').default
    initLanguage: string
    getLang(language?: string): Dictionary
    openTabBatch?: number
    focused?: boolean
    confirmExit?: boolean
    exitFunction?: 'doExit' | 'doRestart'
    lastToggleTerminalSearch?: number
    openLink(url: string): void
    translate(key: string): string
    capitalizeFirstLetter(text: string): string
    reqs: { path: PathHelpers }
    require: {
      (name: 'path'): PathHelpers
      resolve(name: string): string
    }
  }
}
