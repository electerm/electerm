import type { RemoteDesktopEvent } from './remote-desktop'
import type { DesktopStartup, StartupGlobals } from './startup'
import type { DbName } from '../common/db-names'
import type { ProfileConfigChange, ProfileName } from './profile-sync'
import type { SyncType } from '../common/constants/sync'
import type { WebdavSettings } from '../common/webdav-origin'
import type { DataId } from '../common/bookmark-types'
import type { CommonSocket, DesktopSession, FileSocket, GraphicsRoute, GraphicsSize, GraphicsTarget, SessionSocket, SocketConfig } from './socket'
import type { IpcBridge, PackageInfo, PlatformConstants, StartupTheme, SyncHelpers } from './ipc'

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

export type { RemoteDesktopEvent } from './remote-desktop'

export interface WebviewAuthRequest {
  realm?: string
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
  downloadUpgradeFromBrowser?: boolean
  downloadFromBrowser?(path: string): void | Promise<void>
  handleUploadFromBrowser?(path: string, refresh: () => void): unknown
  version: string
  siteName: string
  isDev: boolean
  isWebApp?: boolean
  AITermOfUse?: string
  AIDisclamer?: string
  enableAIFlag?: boolean
  mandatoryGuardrails?: string
  defaultAIPreset?: import('../components/ai/ai-presets').AIPreset
  SyncTermOfUse?: string
  hideLocalTerminal?: boolean
  sysMenus?: readonly string[]
  saveTextNative?(filename: string, text: string): unknown
  saveBlobNative?(filename: string, blob: Blob): unknown
  hasNodePty?: boolean
  isMobileApp?: boolean
  isWin?: boolean
  isMac?: boolean
  packInfo?: PackageInfo
  fsFunctions?: string[]
  extIconPath?: string
  sessionLogPath?: string
  tabCount: number
  basePath?: string
  buildWsUrl?(host: string | undefined, port: number | undefined, token: string | undefined, id: string, type?: string, extra?: string): string
  url?(path: string): string
  syncTypes?: readonly string[]
  disableUpgradeCheck?: boolean
  disableAIFeature?: boolean
  startupTheme?: StartupTheme
  langs?: { id: string, name: string }[]
  fonts?: string[]
  profileRevision?: number
  flushConfig?(): Promise<boolean> | undefined
  restoreProfile?(names: readonly DbName[], patch: ProfileConfigChange['patch']): Promise<boolean>
  deferProfileRefresh?(name: ProfileName): () => void
  profileBusy?(): boolean
  waitForProfileSaves?(): Promise<void>
  restoreWindow?: boolean
  globs?: StartupGlobals
  desktopStartup?: DesktopStartup
  menuAccelerators?: string[]
  versionFile?: string
  widgetRegistryUrl?: string
  openBookmarkWithAIMode?: boolean
  supportSessionTypes?: readonly string[]
  commonWs?: CommonSocket
  wsOpened?: boolean
  openFileSocket?(session: DesktopSession, channel: SessionChannel): Promise<FileSocket>
  openCommonChannel?(token: string): Promise<CommonSocket>
  openSessionSocket?(session: DesktopSession, channel: SessionChannel, url?: string): SessionSocket
  releaseSession?(session: DesktopSession): Promise<unknown>
  graphicsTarget?<Route extends GraphicsRoute>(session: DesktopSession, route: Route, query: GraphicsSize): GraphicsTarget<Route>
}

export type NewAIConfig = Omit<typeof import('../components/ai/ai-config-props.ts').aiConfigDefaults, 'languageAI'> & { languageAI: string | undefined }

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

export type ClientStore = import('../store/store').ClientStore
