import type { DataId } from '../common/bookmark-types'
import type { StoreTab } from '../store/init-state'
import type { SftpCommands } from './sftp'
import type { FileSession } from './socket'

export interface MovePosition {
  x: number
  y: number
}

export interface MoveEndpoint extends FileSession {
  attachToken: string
  shareToken?: string
  supportsLocalCwd?: boolean
  supportsStartupCwd?: boolean
  ftpId?: string
}

export interface McpBackgroundTask {
  id: string
  tabId: string
  command: string
  logFile: string
  pidFile: string
  exitFile: string
  startTime: number
  endTime?: number
  status: 'started' | 'running' | 'completed' | 'cancelled'
  exitCode?: number | null
}

type Side = 'local' | 'remote'
type FilePaths = Record<`${Side}Path`, string>

// The file pane carries its committed listing, including the renderer's
// entry IDs and paths. Listing the directory again would require a login.
export interface FtpSnapshot {
  files: FilePaths &
    Record<`${Side}Keyword` | `sortProp.${Side}` | `sortDirection.${Side}`, string> &
    Record<`${Side}ShowHiddenFile`, boolean> & { searchType: Side | null }
  remoteFiles: (Omit<ReturnType<SftpCommands['list']>[number], 'rights' | 'type'> & {
    id: string
    path: string
    type: 'remote'
    isDirectory: boolean
    isSymbol: boolean
    modifyTimeSortKey?: number
  })[]
}

export interface MoveInput {
  pending: boolean
  awaiting: boolean
  received: boolean
  prompt?: string | null
  password: boolean
  outputLine: string
  truncated: boolean
  authAbove: boolean
  pendingUserInput?: number
  startupOutput: string
  reports?: string[] | null
}

interface TriggerState {
  signature: string
  startAt: number
  seenEnd: number
  consumedEnd: number
  lastFire: number
  firedOnce: boolean
}

type Charsets = (Partial<Record<string, string>> | undefined)[]

// The serializer supplements the screen string with state that cannot be
// replayed from escape sequences alone.
interface BufferSnapshot {
  x: number
  y: number
  tabs: Partial<Record<number, boolean>>
  scrollTop: number
  scrollBottom: number
  savedX: number
  savedY: number
  fg: number
  bg: number
  savedCharsets: Charsets
  savedGlevel: number
  savedOriginMode: boolean
  savedWraparoundMode: boolean
  wrappedRows: number[]
  attributeRuns: number[][]
  links: {
    data: { id?: string, uri: string }
    runs: [row: number, start: number, end: number][]
    style?: { fg: number, bg: number, ext: number }
  }[]
}

export interface TerminalSnapshot {
  screen: string
  cols: number
  rows: number
  scrolledBack: number
  precedingJoinState?: number
  charsets?: Charsets
  glevel?: number
  normal?: BufferSnapshot
  alternate?: BufferSnapshot
  preferences: {
    sftpPathFollowSsh: boolean
    wrapDisabled: boolean
    terminalOverrides: {
      disableKeywordHighlight?: boolean
      showCmdSuggestions?: boolean
      mouseEventsRequireAlt?: boolean
      backspaceMode?: string
      shiftEnterMode?: string
    }
    split: { position: 'auto' | 'left' | 'right' | 'top' | 'bottom', hideLocal: boolean, size: number }
  }
  zoom?: number | null
  files: Partial<FilePaths>
  initialCwd?: string
  localShell?: string
  encode?: string
  input?: (MoveInput & { feedAt?: number, nextFeedAt?: number, exitAt: number }) | null
  triggers?: { buf: string, base: number, carry: string, rules: [DataId, TriggerState][], deferred: [DataId, string][] }
  highlights?: { color: string, buffer: number, savedColors: string[], controlPrefix: string, trailingMatch: string }
  tracker: { cwd: string, shellIntegrationActive: boolean, powerShellVersion: string | null }
  startup: { shellInjected: boolean, shellType: string | null }
  logging: {
    saveTerminalLogToFile: boolean
    addTimeStampToTermLog: boolean
    logPath: string
    logFileName: string
    recording: boolean
    recordingFilePath: string
  }
  backgroundTasks: McpBackgroundTask[]
}

export type MoveSnapshot = TerminalSnapshot | FtpSnapshot

// Only a live session offers an endpoint. The host keeps it until the
// receiving document claims the ticket, even when a snapshot is present.
export type TabMovePayload = { tab: StoreTab } & (
  | { endpoint?: never, snapshot?: never }
  | { endpoint: MoveEndpoint, snapshot: TerminalSnapshot }
  | { endpoint: MoveEndpoint & { ftpId: string }, snapshot: FtpSnapshot }
)

export interface TabOffer {
  ticket: string
  tab: StoreTab
  snapshot?: MoveSnapshot
}

export interface PendingTabMove {
  ticket: string
  snapshot: MoveSnapshot
}
