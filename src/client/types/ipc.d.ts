import type { UncheckedEndpoint } from '../models/profile'
import type { CommandLine, PendingLaunch, StartupGlobals, WindowStorage } from './startup'
import type { StoreConfig } from './platform'
import type { ProfileName, ProfileTables, ProfileCommit, ProfileResult, ProfileSnapshot } from './profile-sync'
import type { MoveEndpoint, MovePosition, TabMovePayload, TabOffer } from './tab-move'
import type { AIMessage } from '../components/ai/ai-context'
import type { AgentTool } from '../components/ai/agent-tools'
import type { InstalledWidget, WidgetConfig, HostWidgetInstance } from './widgets'
import type { WidgetSettings } from '../common/widget-theme'
import type { Attachment, StartupTables } from './database'
import type { DbName } from '../common/db-names'

export type Dictionary = Partial<Record<string, string>>
export type StartupTheme = Record<'main' | 'main-dark' | 'text', string>

export interface PackageInfo {
  name: string
  version: string
  homepage: string
  releases: string
  dependencies: Record<string, string>
  devDependencies?: Record<string, string>
  languageRepo: string
  privacyNoticeLink: string
  author: { name: string, email: string, url: string }
  bugs: { url: string }
  sponsorLink: string
  docsLink: string
}

// The preload sends versions as JSON. common/pre.ts parses it before
// publishing these constants on window.pre.
export interface PlatformConstants {
  isWin: boolean
  isMac: boolean
  isLinux: boolean
  isArm: boolean
  isDev: boolean
  isTest: boolean
  packInfo: PackageInfo
  sep: '/' | '\\'
  tempDir: string
  homeOrTmp: string
  extIconPath: string
  transferKeys: ('pause' | 'resume' | 'destroy')[]
  fsFunctions?: string[]
  profileConnectionKeys?: string[]
  windowSlot?: number
}

export interface SyncHelpers {
  readClipboard(): string | null
  writeClipboard(text: string): void
  resolve(...parts: string[]): string
  join(...parts: string[]): string
  basename(path: string, suffix?: string): string
  openExternal(url: string): void
  showItemInFolder(path: string): void
  osInfo(): { k: string, v: string }[]
}

export interface WidgetAsset {
  instanceId: string
  widgetId: string
  css: string[]
  scripts: boolean
  tokens: string[]
  numbers: Record<string, number>
  settings: WidgetSettings
}

// Web hosts answer over the socket. Older hosts may omit widget support.
export type WidgetSnapshot<T> = T | undefined | Promise<T | undefined>
export type WidgetStyles = Record<string, string>

interface SyncCommands extends SyncHelpers {
  getWidgetAssetInstances(): WidgetSnapshot<WidgetAsset[]>
  getWidgetStyles(): WidgetSnapshot<WidgetStyles>
  getConstants(): PlatformConstants & { versions: string }
  getLocale(language?: string): { language: string, lang: Dictionary }
  getStartupTheme(): StartupTheme | null
  shouldAuth(): boolean
  hasClipboardImage(): boolean | null
  nodePtyCheck(): boolean
  isMaximized(): boolean
  isSystemTitleBar(): boolean
  isSecondInstance(): boolean
  getStorageKey(): string
  getInitTime(): number
  getLoadTime(): { initTime: number, loadTime?: never } | { initTime?: never, loadTime: number }
  setLoadTime(ms: number): void
}

export type ExitAction = 'closeApp' | 'exit' | 'quit'
export interface WindowSize {
  innerWidth: number
  height: number
  screenWidth: number
  screenHeight: number
  isMaximized?: boolean
  isMobile?: boolean
}

// The renderer checks the registry envelope. Installation validates the
// complete record and file manifest in the host.
export interface RegistryRecord {
  id: string
  ref: string
  digest: string
  status: 'public'
  files: unknown[]
}

type WidgetInstall = { id: string } & (
  | { needOverwrite: true, success?: never }
  | { needOverwrite?: never, success: true }
)

type InstallReply = WidgetInstall & { source: string, registryId: string }

export type ItermThemeSource = string | { text: string, name?: string, tags?: string[] }
export interface SerialPortInfo {
  path: string
  manufacturer?: string
  serialNumber?: string
}

export interface SshAgentListing {
  canManage: boolean
  identities: { type: string, comment: string, fingerprint: string }[]
}

type AIReply =
  | { error: string, stack?: string, isStream?: never, response?: never }
  | { error?: never, isStream: true, response?: never, sessionId: string, hasMore: boolean, content: string }
  | { error?: never, isStream: false, response: unknown, usage?: unknown }

export interface AIUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

type AgentReply =
  | { error: string, aborted?: never, message?: never, usage?: never }
  | { error?: never, aborted: true, message?: never, usage?: never }
  | { error?: never, aborted?: never, message: Extract<AIMessage, { role: 'assistant' }>, usage: AIUsage | null }

interface AsyncCommands {
  checkPassword(password: string): boolean
  getEnv(key: string): string | undefined | Dictionary
  createRemoteEditorFile(name: string, text: string): string
  closeRemoteEditorFile(path: string): void
  remoteEditorSaved(path: string, version: string): void
  watchFile(path: string): unknown
  unwatchFile(path: string): unknown
  trashItem(path: string): void
  openFileWithEditor(path: string, command: string): unknown
  checkProtocolRegistration(): Record<string, boolean>
  registerDeepLink(force?: boolean): { registered: false, reason: string } | { registered: true, protocols: Record<string, { success: boolean }> }
  unregisterDeepLink(): Record<string, boolean>
  explorerContextMenu(action: 'status' | 'install' | 'uninstall'): { installed: boolean, present: boolean } | null
  getElectermCommandStatus(): {
    installed: boolean
    inPath: boolean
    binDir: string
    stale?: boolean
    blocked?: boolean
    unpackaged: boolean
  }
  installElectermCommand(): { ok: boolean, message?: string }
  uninstallElectermCommand(): { ok: boolean, message?: string }
  setPassword(password: string): boolean
  autoSyncDue(interval: number): boolean
  recordAutoSync(): void
  init(): StartupGlobals
  checkDbUpgrade(): false | { dbVersion: string, packVersion: string }
  checkMigrate(): boolean
  migrate(): unknown
  doUpgrade(): unknown
  initCommandLine(): CommandLine | false | undefined
  loadSshConfig(): UncheckedEndpoint[]
  lookup(host: string): string[]
  checkHost(host: string, port: string | number): { ok: boolean, ping: boolean, port: boolean, error?: string }
  listAgentIdentities(socket?: string): SshAgentListing | undefined
  changeSshProvider(action: 'load' | 'unload', pin?: string): boolean | undefined
  windowReady(): PendingLaunch[]
  getPendingDeepLink(): Extract<PendingLaunch, { channel: 'open-tab' }>['data'] | undefined
  getPendingVvFile(): CommandLine | undefined
  saveUserConfig(config: Partial<StoreConfig>): unknown
  readProfile(name: ProfileName): ProfileSnapshot
  commitProfileChange(...args: ProfileCommit): ProfileResult
  restoreProfile(tables: ProfileTables, patch: Partial<StoreConfig>): ProfileResult
  moveTabToNewWindow(position?: MovePosition): string | false
  offerTab(ticket: string, payload: TabMovePayload | null): boolean
  setTabMoveConfirming(ticket: string, waiting: boolean): boolean
  requestTabDrop(slot: number, dragId: string): TabOffer | false
  getInitialTab(): TabOffer | false | null | undefined
  claimTab(ticket: string, accept: boolean): boolean | MoveEndpoint | undefined
  listSerialPorts(): SerialPortInfo[]
  listItermThemes(id?: string): ItermThemeSource[]
  listWidgets(): InstalledWidget[]
  listWidgetInstances(): HostWidgetInstance[]
  runWidget(widgetId: string, config?: WidgetConfig): unknown
  runWidgetFunc(instanceId: HostWidgetInstance['instanceId'], funcName: string, ...args: unknown[]): unknown
  stopWidget(instanceId: HostWidgetInstance['instanceId']): unknown
  prepareMcpLaunch(hasMcpAutoRun: boolean): { notice: string, needsKey?: never } | { needsKey: boolean, notice?: never } | undefined
  startPendingMcp(key?: string): void
  callWidgetFunc(id: string, method: string, ...args: unknown[]): unknown
  importWidget(directory: string, overwrite: boolean): WidgetInstall
  importWidgetFromSource(input: string, overwrite: boolean): WidgetInstall & { source: string }
  deleteWidget(widgetId: string): { id: string, success: true }
  importWidgetFromRegistry(record: RegistryRecord, overwrite: boolean): InstallReply
  loadInitData(names: readonly DbName[]): StartupTables | undefined
  AIlistModels(baseURL: string, apiKey?: string, authHeaderName?: string, proxy?: string):
    { models: string[], error?: never } | { error: string, models?: never }
  getStreamContent(sessionId: string):
    { error: string, content?: never, hasMore?: never, isStream?: never } |
    { content: string, hasMore: boolean, error?: string, isStream: true }
  stopStream(sessionId: string): { stopped: true } | { error: string }
  stageChatImage(imageType: string, bytes: ArrayBuffer): string | undefined
  discardChatImage(tempImage: string): void
  AIchat(prompt: string, model?: string, role?: string, baseURL?: string, path?: string, apiKey?: string,
    proxy?: string, stream?: boolean, authHeaderName?: string, messages?: readonly AIMessage[] | null, format?: string): AIReply
  AIchatWithTools(messages: readonly AIMessage[], model?: string, baseURL?: string, path?: string, apiKey?: string,
    proxy?: string, tools?: readonly AgentTool[], authHeaderName?: string, format?: string, requestId?: string): AgentReply
  abortAIRequest(requestId: string): { aborted: true } | { error: string }
  saveAIChatImageTurn(row: { _id: string, chatSessionId: string, attachments: readonly Attachment[] }): { attachments: Attachment[] } | undefined
  windowStorage(snapshot?: Record<string, string | null>): unknown
  encryptAsync(data: string, pass: string): string
  decryptAsync(data: string, pass?: string | null): string
  getScreenSize(): { width: number, height: number }
  setWindowSize(size: WindowSize): void
  setTitle(title: string): void
  setBackgroundColor(color: string | null): void
  setTitleBarOverlay(colors: { color: string, symbolColor: string }): void
  newWindow(): boolean
  openDevTools(): void
  minimize(): void
  maximize(): void
  unmaximize(): void
  focusWindow(): void
  closeApp(action?: ExitAction): void
  exit(): void
  quit(): void
  restart(action?: 'restart'): void
  setCloseAction(action: ExitAction): void
  getProfileRevision(): number
  loadFontList(): string[]
}

// Preserve the argument tuple and return type for known commands. Other
// host extensions need to narrow their own replies at the call site.
type Command<Commands, Name extends string> = Name extends keyof Commands
  ? Commands[Name]
  : (...args: unknown[]) => unknown

// If the name is a union, the arguments must fit every possible call.
// Inference from a function parameter intersects the argument tuples.
type AcceptArgs<Fn> = Fn extends (...args: infer Args) => unknown ? (args: Args) => void : never
type SharedArgs<Fn> = AcceptArgs<Fn> extends (args: infer Args extends unknown[]) => void ? Args : never

interface McpRequest {
  requestId: string
  action: string
  data?: { toolName?: string, args?: object, transferPolicy?: object }
}

interface Events {
  'tab-drop': [request: { dragId: string, ticket: string }]
  'file-change': [text: string]
  'remote-editor-change': [path: string, version: string]
  'mcp-request': [request: McpRequest]
  'add-tab-from-command-line': [data: CommandLine]
  'open-tab': [data: Extract<PendingLaunch, { channel: 'open-tab' }>['data']]
  'widget-assets': [instances: WidgetAsset[]]
  'widget-css': [payload: { id: string, css: string }]
  'confirm-exit': [action: ExitAction]
  'profile-change': [name: ProfileName]
}

export type IpcListener<Name extends string> =
  (event: unknown, ...args: Name extends keyof Events ? Events[Name] : unknown[]) => void

export interface IpcBridge {
  runSync<Name extends string>(
    name: Name, ...args: SharedArgs<Command<SyncCommands, NoInfer<Name>>>
  ): ReturnType<Command<SyncCommands, Name>>
  runGlobalAsync(name: 'getEnv'): Promise<Dictionary>
  runGlobalAsync(name: 'windowStorage'): Promise<WindowStorage | null | undefined>
  runGlobalAsync<Name extends string>(
    name: Name, ...args: SharedArgs<Command<AsyncCommands, NoInfer<Name>>>
  ): Promise<ReturnType<Command<AsyncCommands, Name>>>
  ipcOnEvent<Name extends string>(name: Name, listener: IpcListener<Name>): void
  ipcOffEvent<Name extends string>(name: Name, listener: IpcListener<Name>): void
  getZoomFactor(): number
  setZoomFactor(factor: number): void
}
