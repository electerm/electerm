import { getTerminalRef } from '../components/common/ref.ts'
import { getIdleShellInfo } from '../components/terminal/idle-shell.ts'
import { quotePosixShellArg } from '../components/terminal/ssh-reload-state.ts'
import type {
  McpPrepareZmodemArgs,
  McpZmodemArgs,
  McpZmodemDownloadArgs,
  McpZmodemPolicy,
  McpZmodemUploadArgs
} from '../types/mcp-transfer'
import type { TransferDirection } from '../types/sftp'

export type Selection = { files: string[] } | { saveFolder: string, allowedNames?: string[] }
type TransferSocket = { moving?: boolean, attached?: boolean }

interface TransferClient {
  socket?: TransferSocket | null
  isActive: boolean
  pendingMcpSelection?: Selection | null
  setMcpSelection(selection: Selection, commandFinished?: () => boolean): void
  clearMcpSelection(): void
}

export interface TransferTerminal {
  socket?: TransferSocket | null
  trzszClient?: TransferClient | null
  zmodemClient?: TransferClient | null
  xmodemClient?: TransferClient | null
  batchInput(command: string): void
}

type StartArgs =
  | [direction: 'upload', args: McpZmodemUploadArgs, policy: McpZmodemPolicy]
  | [direction: 'download', args: McpZmodemDownloadArgs, policy: McpZmodemPolicy]

const retry = 'Wait for an idle, supported shell prompt or use SFTP or a manual transfer.'

function checkPath (path: unknown) {
  // These are terminal keystrokes. Quoting cannot protect line editing,
  // escape sequences or a premature Enter.
  if (typeof path !== 'string' || !path.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(path)) {
    throw new Error('Expected a non-empty file path without control characters')
  }
}

function quoteRemoteFile (file: string, shell: string): string {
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

function downloadBasenames (files: string[], windowsPaths: boolean) {
  // Backslashes are literal on POSIX. Leave whitespace and other filename
  // normalization to the receiver so it treats both sides identically.
  return files.map(file => {
    const path = windowsPaths ? file.replace(/^[a-z]:/i, '').replace(/\\/g, '/') : file
    return path.slice(path.lastIndexOf('/') + 1)
  })
}

export function zmodemCommand<D extends TransferDirection> (direction: D, args: McpZmodemArgs[NoInfer<D>], shell: string) {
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

export async function prepareZmodem (args: McpPrepareZmodemArgs) {
  const tabId = args.tabId || window.store.activeTabId
  const prompt = tabId && await getIdleShellInfo(tabId)
  if (!prompt) throw new Error(retry)
  return { tabId, command: zmodemCommand(args.direction, args, prompt.shell) }
}

export async function startZmodem (...[direction, args, policy]: StartArgs) {
  const { store } = window
  const { tabId, protocol = 'rzsz' } = args
  const upload = direction === 'upload'
  const saveFolder = upload ? '' : args.saveFolder
  const tab = store.tabs.find(t => t.id === tabId)
  const term: TransferTerminal | undefined = getTerminalRef(tabId)
  const client = protocol === 'trzsz' ? term?.trzszClient : term?.zmodemClient
  if (!tab || !term || !client || !policy?.approvedCommand || !Number.isFinite(policy.expiresAt)) {
    throw new Error('Missing Zmodem session or command approval')
  }

  const files = upload ? args.files : args.remoteFiles
  if (upload) {
    for (const fromPath of files) {
      if (Date.now() >= policy.expiresAt) throw new Error('Zmodem request timed out')
      const parts = fromPath.split(/[/\\]/)
      const name = parts[parts.length - 1].trimStart()
      await store.mcpApproveTransfer({
        direction,
        fromPath,
        toPath: './' + name,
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
      fromPath: files,
      toPath: saveFolder,
      isDirectory: true,
      host: tab.host
    }, policy)
  }

  // Approval can take time. Never type into a replacement connection, a
  // partially edited line or a different shell after the dialog closes.
  const prompt = await getIdleShellInfo(tabId)
  if (Date.now() >= policy.expiresAt) throw new Error('Zmodem request timed out')
  if (!prompt || !store.tabs.includes(tab) || getTerminalRef(tabId) !== term ||
      client.socket !== term.socket || term.socket?.moving || term.socket?.attached === false ||
      zmodemCommand(direction, args, prompt.shell) !== policy.approvedCommand) {
    throw new Error(retry)
  }
  if ([term.trzszClient, term.zmodemClient, term.xmodemClient].some(c => c?.isActive || c?.pendingMcpSelection)) {
    throw new Error('A transfer is already in progress')
  }
  if (upload) {
    client.setMcpSelection({ files })
  } else {
    client.setMcpSelection({
      saveFolder,
      allowedNames: downloadBasenames(files, prompt.windowsPaths)
    }, prompt.commandFinished)
  }
  try {
    // Approval belongs to this terminal even when keyboard broadcast is on.
    term.batchInput(policy.approvedCommand)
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
  } as const
}
