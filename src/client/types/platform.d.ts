import type { IpcBridge, PackageInfo, PlatformConstants, SyncHelpers } from './ipc'
import type { StoreTab, BookmarkGroup, BookmarkId, StoreRecord } from '../store/init-state.js'

export type OpenDialogResult = string[] | { fileName: string, fileContent: string } | undefined
export interface SaveDialogResult {
  canceled: boolean
  filePath: string
}

// Desktop, browser and mobile hosts provide different parts of the bridge.
export interface HostApi extends Partial<IpcBridge> {
  getPathForFile?(file: File): string | null
  openDialog?(options: object): Promise<OpenDialogResult>
  saveDialog?(options: object): Promise<SaveDialogResult>
  fetch?(url: string, options?: globalThis.RequestInit): Promise<Response>
  requestCommonChannel?(requestId: string, token: string): void
  requestSessionPort?(pid: string, attachToken: string, requestId: string, channel: object): Promise<unknown>
  releaseSession?(pid: string, attachToken: string): Promise<unknown>
}

export interface Preload extends IpcBridge, PlatformConstants, SyncHelpers {
  versions: Record<string, string>
  requireAuth: boolean
}

export interface ClientEnvironment {
  version: string
  siteName: string
  isDev: boolean
  isWebApp?: boolean
  isMobileApp?: boolean
  isWin?: boolean
  isMac?: boolean
  packInfo?: PackageInfo
  fsFunctions?: string[]
  extIconPath?: string
  basePath?: string
  url?(path: string): string
  disableUpgradeCheck?: boolean
  disableAIFeature?: boolean
  startupTheme?: Record<string, string>
  langs?: { id: string, name: string }[]
  fonts?: string[]
  profileRevision?: number
  restoreWindow?: boolean
  openCommonChannel?(token: string): Promise<unknown>
  openSessionSocket?(session: { pid: string, attachToken: string }, channel: object, url?: string): unknown
}

// Reuse the store's record types. Loading the whole method registry
// would make inference depend on window.store itself.
export interface ClientStore {
  tabs: StoreTab[]
  activeTabId: string
  bookmarks: (StoreRecord & { id: BookmarkId })[]
  bookmarkGroups: (string | BookmarkGroup)[]
  innerWidth: number
  height: number
  isMobile: boolean
  isTouchDevice: boolean
  appPath: string
  wsInited: boolean
  readonly currentTab: StoreTab | null
  _config: { language?: string }
  readonly config: { language?: string }
  onError(error: unknown): void
  triggerResize(): void
}
