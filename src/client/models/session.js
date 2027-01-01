import { pick } from 'lodash-es'
import { typeMap } from '../common/constants/transfer.js'
import getProxy from '../common/get-proxy.js'
import clone from '../common/to-simple-obj.js'

// Graphics sessions retain the protocol type and allow a per-tab timeout.
export function graphicsSessionOptions (tab, config, tabId) {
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
export function terminalSessionOptions (tab, config, { cols, rows, logName, sessionLogPath, extra, execKey }) {
  const shell = tab[execKey] ? tab : config
  const exec = {}
  if (!tab.host && shell[execKey]) {
    const argsKey = execKey + 'Args'
    exec[execKey] = shell[execKey]
    exec[argsKey] = shell[argsKey] || []
  }
  const options = {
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
