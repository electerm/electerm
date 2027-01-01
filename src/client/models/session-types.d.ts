import type { DataId } from '../common/bookmark-types'

export type ExecKey = 'execWindows' | 'execMac' | 'execLinux'
export type Executables = Partial<Record<ExecKey, string> & Record<`${ExecKey}Args`, readonly string[]>>

export interface SessionSettings extends Executables {
  proxy?: unknown
  enableGlobalProxy?: boolean
  saveTerminalLogToFile?: boolean
  addTimeStampToTermLog?: boolean
  keepaliveCountMax?: number
  keepaliveInterval?: number
  keyword2FA?: string | readonly string[]
  debug?: boolean
}

export interface SessionFields extends SessionSettings {
  tabId?: DataId
  uid?: DataId
  srcTabId?: DataId
  termType?: string
  term?: string
  readyTimeout?: number | null
  cols?: number
  rows?: number
  encode?: string
  enableSsh?: boolean
  startDirectoryLocal?: string
}
