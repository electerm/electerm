import type { StartupTables } from './database'
import type { Dictionary } from './ipc'
import type { StoreConfig } from './platform'
import type { TabInput } from '../store/tab'
import type { ParsedQuickConnect } from '../common/parse-quick-connect'

export interface StartupGlobals {
  config: Partial<StoreConfig>
  profileRevision?: number
  restoreWindow?: boolean
  passwordRecoveryFile?: string | null
  installSrc: string
  appPath: string
  exePath?: string
  isPortable: boolean
  widgetLogPath?: string
  menuAccelerators?: string[]
  langs: { id: string, name: string }[]
  langMap?: Dictionary
}

export type WindowStorage = Record<string, string | null>

interface StartupReads {
  init: Promise<StartupGlobals>
  tables: Promise<StartupTables | undefined>
  storage: Promise<WindowStorage | null | undefined>
}

// A concurrent save invalidates the tables and storage read before mount.
export type StartupData = (StartupReads & { refreshConfig?: false }) | {
  init: StartupReads['init']
  refreshConfig: true
  tables?: never
  storage?: never
}

export interface DesktopStartup extends StartupReads {
  take(): Promise<StartupData>
}

export interface CommandLine {
  argv?: string[]
  cwd?: string
  isHelp?: boolean
  helpInfo?: string
  vvFile?: string | null
  options?: {
    opts?: string
    password?: string
    passphrase?: string
    privateKeyPath?: string
    setEnv?: string
    title?: string | true
    user?: string
    port?: string
    sftpOnly?: boolean
    type?: string
    tp?: string
    initFolder?: string
    batchOp?: string
    mcp?: boolean
  }
}

export type PendingLaunch =
  | { channel: 'open-tab', data: TabInput | ParsedQuickConnect }
  | { channel: 'add-tab-from-command-line', data: CommandLine }
