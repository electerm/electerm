import type { conflictPolicies } from '../common/mcp-transfer-guard'
import type { TransferDirection } from './sftp'

export interface McpTransferPolicy {
  strict?: boolean
  autoConfirm?: boolean
}

export interface McpTransferSpec {
  direction: TransferDirection
  fromPath: string
  toPath: string
  host?: string
  // The local side is a folder and the transfer walks its whole subtree.
  isDirectory?: boolean
  conflictPolicy?: typeof conflictPolicies[number] | 'overwrite' | 'rename'
}

export interface McpSftpPathArgs {
  tabId?: string
  remotePath: string
}

export interface McpSftpTransferArgs extends McpSftpPathArgs {
  localPath: string
  conflictPolicy?: typeof conflictPolicies[number]
}

interface ZmodemOptions {
  tabId?: string
  protocol?: 'rzsz' | 'trzsz'
}

export interface McpZmodemArgs {
  upload: ZmodemOptions & { files: string[], remoteFiles?: never, saveFolder?: never }
  download: ZmodemOptions & { remoteFiles: string[], saveFolder: string, files?: never }
}

export type McpPrepareZmodemArgs =
  | ({ direction: 'upload' } & McpZmodemArgs['upload'])
  | ({ direction: 'download' } & McpZmodemArgs['download'])

// Preparation pins the target tab. The widget approves that exact command for a limited time.
export type McpZmodemUploadArgs = McpZmodemArgs['upload'] & { tabId: string }
export type McpZmodemDownloadArgs = McpZmodemArgs['download'] & { tabId: string }

export interface McpZmodemPolicy extends McpTransferPolicy {
  approvedCommand: string
  expiresAt: number
}
