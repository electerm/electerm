import type { conflictPolicies } from '../common/mcp-transfer-guard'

export interface McpTransferPolicy {
  strict?: boolean
  autoConfirm?: boolean
}

export type McpTransferSpec = {
  toPath: string
  host?: string
  // The local side is a folder, including a terminal download destination.
  isDirectory?: boolean
  conflictPolicy?: typeof conflictPolicies[number] | 'overwrite' | 'rename'
} & (
  | { direction: 'upload', fromPath: string }
  | { direction: 'download', fromPath: string | string[] }
)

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
