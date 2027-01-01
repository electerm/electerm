import { getTerminalRef } from '../components/common/ref.js'
import { getIdleShellType } from '../components/terminal/idle-shell.js'
import { quotePosixShellArg } from '../components/terminal/ssh-reload-state.js'

const retry = 'Wait for an idle, supported shell prompt or use SFTP or a manual transfer.'

function checkPath (path) {
  // These are terminal keystrokes. Quoting cannot protect line editing,
  // escape sequences or a premature Enter.
  if (typeof path !== 'string' || !path.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(path)) {
    throw new Error('Expected a non-empty file path without control characters')
  }
}

function quoteRemoteFile (file, shell) {
  // Quoting alone does not stop sz/tsz from parsing a leading option.
  const path = file.startsWith('-') ? './' + file : file
  switch (shell) {
    case 'bash':
    case 'zsh':
    case 'sh':
    case 'dash':
    case 'ash':
      return quotePosixShellArg(path)
    case 'fish':
      return "'" + path.replace(/['\\]/g, '\\$&') + "'"
    case 'pwsh':
    case 'powershell':
      // PowerShell also treats typographic single quotes as delimiters.
      if (/[\u2018-\u201b]/.test(path)) break
      return "'" + path.replace(/'/g, "''") + "'"
    case 'cmd':
      // Percent and delayed expansion can happen inside double quotes.
      if (/["%!]/.test(path)) break
      return '"' + path + '"'
  }
  throw new Error('Cannot safely quote this file name. ' + retry)
}

export function zmodemCommand (direction, args, shell) {
  const upload = direction === 'upload'
  const files = upload ? args.files : args.remoteFiles
  if (!Array.isArray(files) || !files.length) {
    throw new Error((upload ? 'files' : 'remoteFiles') + ' array is required')
  }
  files.forEach(checkPath)
  const trzsz = args.protocol === 'trzsz'
  if (upload) return trzsz ? 'trz' : 'rz'
  checkPath(args.saveFolder)
  return (trzsz ? 'tsz ' : 'sz ') + files.map(file => quoteRemoteFile(file, shell)).join(' ')
}

export async function prepareZmodem (args) {
  const tabId = args.tabId || window.store.activeTabId
  const shell = tabId && await getIdleShellType(tabId)
  if (!shell) throw new Error(retry)
  return { tabId, command: zmodemCommand(args.direction, args, shell) }
}

export async function startZmodem (direction, args, policy) {
  const { store } = window
  const { tabId, protocol = 'rzsz', saveFolder } = args
  const tab = store.tabs.find(t => t.id === tabId)
  const term = getTerminalRef(tabId)
  const client = protocol === 'trzsz' ? term?.trzszClient : term?.zmodemClient
  if (!tab || !client || !policy?.approvedCommand || !Number.isFinite(policy.expiresAt)) {
    throw new Error('Missing Zmodem session or command approval')
  }

  const upload = direction === 'upload'
  const files = upload ? args.files : args.remoteFiles
  const names = files.map(fromPath => fromPath.split(/[/\\]/).pop().trimStart())
  if (upload) {
    for (let i = 0; i < files.length; i++) {
      if (Date.now() >= policy.expiresAt) throw new Error('Zmodem request timed out')
      await store.mcpApproveTransfer({
        direction,
        fromPath: files[i],
        toPath: './' + names[i],
        host: tab.host
      }, policy)
    }
  } else {
    if (Date.now() >= policy.expiresAt) throw new Error('Zmodem request timed out')
    // The remote peer, not remoteFiles, chooses the names that arrive on the
    // wire. Review the destination folder as a whole (a folder transfer) and
    // let the receiver accept only the names approved here.
    await store.mcpApproveTransfer({
      direction,
      fromPath: files.join(', '),
      toPath: saveFolder,
      isDirectory: true,
      host: tab.host
    }, policy)
  }

  // Approval can take time. Never type into a replacement connection, a
  // partially edited line or a different shell after the dialog closes.
  const shell = await getIdleShellType(tabId)
  if (Date.now() >= policy.expiresAt) throw new Error('Zmodem request timed out')
  if (!shell || !store.tabs.includes(tab) || getTerminalRef(tabId) !== term ||
      client.socket !== term.socket || term.socket?.moving || term.socket?.attached === false ||
      zmodemCommand(direction, args, shell) !== policy.approvedCommand) {
    throw new Error(retry)
  }
  if ([term.trzszClient, term.zmodemClient, term.xmodemClient].some(c => c?.isActive || c?.pendingMcpSelection)) {
    throw new Error('A transfer is already in progress')
  }
  client.setMcpSelection(upload ? { files } : { saveFolder, allowedNames: names })
  try {
    term.runQuickCommand(policy.approvedCommand)
  } catch (err) {
    client.clearMcpSelection()
    throw err
  }

  const command = policy.approvedCommand.split(' ')[0]
  return {
    success: true,
    protocol,
    command,
    message: command + ' ' + direction + ' initiated for ' + files.length + ' file(s)' + (upload ? '' : ' to ' + saveFolder),
    ...(upload ? { files } : { remoteFiles: files, saveFolder }),
    tabId
  }
}
