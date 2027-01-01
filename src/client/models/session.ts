import { pick } from 'lodash-es'
import { typeMap } from '../common/constants/transfer.ts'
import getProxy from '../common/get-proxy.ts'
import clone from '../common/to-simple-obj.ts'
import type { DataId } from '../common/bookmark-types'
import type { Endpoint } from './profile.ts'
import type { Executables, ExecKey, SessionSettings } from './session-types'

interface SessionConfig extends SessionSettings, Record<string, unknown> {
  terminalType: string
  sshReadyTimeout: number
}

interface TerminalParams {
  cols: number
  rows: number
  execKey: ExecKey
  logName?: string
  sessionLogPath?: string
  extra?: Endpoint | null
}

// Tab and extra can override the initial defaults, even with undefined.
interface SessionOptions<Timeout extends number | undefined = number> extends Endpoint {
  readyTimeout: Timeout
  proxy: string
}

interface TerminalOptions extends SessionOptions {
  type: 'remote' | 'local'
  logName?: string
  sessionLogPath?: string
}

// Graphics sessions retain the protocol type and allow a per-tab timeout.
export function graphicsSessionOptions<C extends Partial<SessionConfig>> (
  tab: Endpoint,
  config: C,
  tabId?: DataId
): SessionOptions<number | C['sshReadyTimeout']> {
  return clone({
    term: tab.term || config.terminalType,
    tabId,
    uid: tab.id,
    srcTabId: tab.id,
    termType: tab.type,
    ...tab,
    proxy: getProxy(tab, config),
    readyTimeout: tab.readyTimeout ?? config.sshReadyTimeout
  })
}

// The terminal service uses type for the transport and termType for the
// protocol. Keep the executable and its arguments from the same source.
export function terminalSessionOptions (
  tab: Endpoint,
  config: SessionConfig,
  { cols, rows, logName, sessionLogPath, extra, execKey }: TerminalParams
) {
  const shell = tab[execKey] ? tab : config
  const exec: Executables = {}
  if (!tab.host && shell[execKey]) {
    const argsKey = (execKey + 'Args') as `${ExecKey}Args`
    exec[execKey] = shell[execKey]
    exec[argsKey] = shell[argsKey] || []
  }
  const options: TerminalOptions = {
    cols,
    rows,
    term: tab.term || config.terminalType,
    saveTerminalLogToFile: config.saveTerminalLogToFile,
    ...tab,
    ...extra,
    ...exec,
    logName,
    sessionLogPath,
    ...pick(config, ['addTimeStampToTermLog', 'keepaliveCountMax', 'keyword2FA', 'debug']),
    keepaliveInterval: tab.keepaliveInterval || config.keepaliveInterval,
    tabId: tab.id,
    uid: tab.id,
    srcTabId: tab.id,
    termType: tab.type,
    readyTimeout: config.sshReadyTimeout,
    proxy: getProxy(tab, config),
    type: tab.host ? typeMap.remote : typeMap.local
  }
  // Keep the serialized screen and startup scripts in the renderer. Only a
  // dedicated tab menu action may add a sharing token after this point.
  delete options._reloadState
  delete options.runScripts
  delete options.shareFrom
  return { options: clone(options), localShell: exec[execKey] || '' }
}
