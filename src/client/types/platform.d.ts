import type { ThemeStore } from '../common/online-themes'
import type { SplitLayout } from '../common/constants/layout'
import type { SyncType } from '../common/constants/sync'
import type { WebdavSettings } from '../common/webdav-origin'
import type { DataId } from '../common/bookmark-types'
import type { Endpoint } from '../models/profile'
import type { CommonSocket, FileSession, FileSocket, SocketConfig } from './socket'
import type { IpcBridge, PackageInfo, PlatformConstants, StartupTheme, SyncHelpers } from './ipc'
import type { StoreRecord, StoreState, StoreTab } from '../store/init-state'
import type { DbName, SettingName } from '../common/db-names'

interface DialogOptions {
  title?: string
  defaultPath?: string
  buttonLabel?: string
  message?: string
  filters?: readonly { name: string, extensions: readonly string[] }[]
  securityScopedBookmarks?: boolean
}

type DialogProperty = 'showHiddenFiles' | 'createDirectory' | 'treatPackageAsDirectory' | 'dontAddToRecent'
export interface OpenDialogOptions extends DialogOptions {
  filename?: string
  content?: string
  noBrowserTransfer?: boolean
  properties?: readonly (DialogProperty | 'openFile' | 'openDirectory' | 'multiSelections' | 'promptToCreate' | 'noResolveAliases')[]
}

export interface SaveDialogOptions extends DialogOptions {
  nameFieldLabel?: string
  showsTagField?: boolean
  properties?: readonly (DialogProperty | 'showOverwriteConfirmation')[]
}

export type OpenDialogResult = string[] | { fileName: string, fileContent: string } | undefined
export interface SaveDialogResult {
  canceled: boolean
  filePath: string
}

export interface RemoteDesktopEvent {
  type: string
  id?: string
  value?: unknown
  stopped?: boolean
}

interface WebviewAuthRequest {
  id: number
  url: string
  host: string
  isProxy: boolean
}

export interface SessionChannel {
  route: 'terminals' | 'sftp' | 'transfer' | 'rdp' | 'vnc' | 'spice'
  id: string
  query?: Record<string, unknown>
  protocols?: readonly string[]
}

// Desktop, browser and mobile hosts provide different parts of the bridge.
export interface HostApi extends Partial<IpcBridge> {
  getPathForFile?(file: File): string | null
  openDialog?(options: OpenDialogOptions): Promise<OpenDialogResult>
  saveDialog?(options: SaveDialogOptions): Promise<SaveDialogResult>
  fetch?(url: string, options?: globalThis.RequestInit): Promise<Response>
  requestCommonChannel?(requestId: string, token: string): void
  requestSessionPort?(pid: string, attachToken: string, requestId: string, channel: SessionChannel): Promise<unknown>
  releaseSession?(pid: string, attachToken: string): Promise<unknown>
  onRemoteDesktop?(listener: (event: RemoteDesktopEvent) => void): () => void
  onWebviewAuthRequest?(listener: (request: WebviewAuthRequest) => void): () => void
  sendWebviewAuthResponse?(response: { id: number, username: string, password: string }): void
  sendMcpResponse?(response: { requestId: string } & ({ result: unknown } | { error: string })): void
}

interface IconPaths {
  iconServePath?: string
  iconDir?: string
}

export interface Preload extends IpcBridge, PlatformConstants, SyncHelpers, IconPaths {
  readClipboardSync?(): string | null | Promise<string | null>
  versions: Partial<Record<string, string>>
  requireAuth: boolean
}

export interface ClientEnvironment extends IconPaths {
  version: string
  siteName: string
  isDev: boolean
  isWebApp?: boolean
  AITermOfUse?: string
  SyncTermOfUse?: string
  hideLocalTerminal?: boolean
  saveTextNative?(filename: string, text: string): unknown
  saveBlobNative?(filename: string, blob: Blob): unknown
  isMobileApp?: boolean
  isWin?: boolean
  isMac?: boolean
  packInfo?: PackageInfo
  fsFunctions?: string[]
  extIconPath?: string
  sessionLogPath?: string
  tabCount: number
  basePath?: string
  url?(path: string): string
  syncTypes?: readonly string[]
  disableUpgradeCheck?: boolean
  disableAIFeature?: boolean
  startupTheme?: StartupTheme
  langs?: { id: string, name: string }[]
  fonts?: string[]
  profileRevision?: number
  restoreWindow?: boolean
  versionFile?: string
  widgetRegistryUrl?: string
  openBookmarkWithAIMode?: boolean
  commonWs?: CommonSocket
  wsOpened?: boolean
  openFileSocket?(session: FileSession, channel: SessionChannel): Promise<FileSocket>
  openCommonChannel?(token: string): Promise<CommonSocket>
  openSessionSocket?(session: { pid: string, attachToken: string }, channel: SessionChannel, url?: string): unknown
}

export type NewAIConfig = Omit<typeof import('../components/ai/ai-config-props.js').aiConfigDefaults, 'languageAI'> & { languageAI: string | undefined }

type Defaults = typeof import('../common/default-setting').default

type Settings = typeof import('../common/setting-options')
type Toggle = Settings['commonSettingToggles'][number] | Settings['terminalSettingToggles'][number]

type SyncField = 'AccessToken' | 'ApiUrl' | 'GistId' | 'Proxy' | 'SyncPassword' | 'Url'
export interface SyncSettings extends WebdavSettings,
  Partial<Record<`${SyncType}${SyncField}`, string>>,
  Partial<Record<`${SyncType}LastSyncTime`, number>> {
  lastUpdateTime?: number
  autoSync?: boolean
  autoSyncInterval?: number
  autoSyncDirection?: 'upload' | 'download'
  syncEncrypt?: boolean
  webdavSkipVerify?: boolean
}

export interface StoreConfig extends SocketConfig, Partial<Defaults>, Partial<Record<Toggle, boolean>> {
  rightClickBehavior?: keyof typeof import('../common/right-click-behavior').rightClickBehaviors
  customCss?: string
  disableKeywordHighlight?: boolean
  disableSshHistory?: boolean
  terminalTimeout?: number
  zoom?: number
  theme?: DataId
  favoriteThemeIds?: DataId[]
  shortcuts?: Record<string, string>
  keywords?: import('../common/keyword-presets').Keyword[]
  skipVersion?: string
  activeAIConfigId?: string | number
  proxy?: unknown
  language?: string
  syncSetting?: SyncSettings
}

type ItemCollection = DbName | Exclude<SettingName, 'setting'>
type ItemRow<K extends ItemCollection> = Extract<StoreState[K][number], object>
type EffectiveTheme = ReturnType<typeof import('../common/resolve-theme').resolveTheme>

// Keep the contracts used by typed callers while the corresponding method
// groups are still implemented in JavaScript.
export interface PendingStoreMethods extends Omit<ThemeStore, 'terminalThemes'> {
  applyProfile(hop: Endpoint): Endpoint
  addItem<K extends ItemCollection>(item: ItemRow<K>, collection: K): void
  editItem<K extends ItemCollection>(id: DataId, changes: Partial<ItemRow<K>>, collection: K): void
  updateTab(id: DataId, changes: Partial<StoreTab>): void
  listWidgets(): Promise<import('../common/credential-provider-utils').ProviderWidget[]>
  getTerminalThemes(): readonly import('../common/terminal-theme').TerminalTheme[]
  newAIConfig(): NewAIConfig
  delTab(id: string): void
  getThemeConfig(): EffectiveTheme['themeConfig']
  getUiThemeConfig(): EffectiveTheme['uiThemeConfig']
  getBookmarkGroupsTotal(): StoreState['bookmarkGroups']
  openSettingModal(): void
  setConfig(updates: Partial<StoreConfig>, version?: number): void
  setLayout(layout: SplitLayout, redistribute?: boolean): void
  getSidebarList(tab: SettingName): StoreRecord[]
}

export type ClientStore = import('../store/store').ClientStore
