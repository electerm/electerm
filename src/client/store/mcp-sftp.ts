import deepCopy from 'json-deep-copy'
import uid from '../common/uid.ts'
import { getSftpRef } from '../components/common/ref.ts'
import {
  getLocalFileInfo,
  getRemoteFileInfo
} from '../components/sftp/file-read.ts'
import {
  decideTransferApproval,
  normalizeConflictPolicy
} from '../common/mcp-transfer-guard.ts'
import type { FileTransfer, TransferHistory } from '../models/transfer'
import type { McpSftpPathArgs, McpSftpTransferArgs, McpTransferPolicy, McpTransferSpec } from '../types/mcp-transfer'
import type { SftpOperations } from '../types/sftp'
import type { FileSession } from '../types/socket'

export interface SftpPane {
  sessionEndpoint?: FileSession
  sftp?: SftpOperations | null
  connectRemote(): Promise<SftpOperations | null | undefined>
}

type QueuedTransfer = FileTransfer & { id: string }

export default {
  async mcpGetSshSftpRef (tabId?: string) {
    const { store } = window
    const resolvedTabId = tabId || store.activeTabId
    if (!resolvedTabId) {
      throw new Error('No active tab')
    }
    const tab = store.tabs.find(t => t.id === resolvedTabId)
    if (!tab) {
      throw new Error(`Tab not found: ${resolvedTabId}`)
    }
    if (tab.type !== 'ssh' && tab.type !== 'ftp') {
      throw new Error(`Tab "${resolvedTabId}" is not an SSH/SFTP tab (type: ${tab.type || 'local'})`)
    }
    const sftpEntry: SftpPane | undefined = getSftpRef(resolvedTabId)
    if (tab.type === 'ssh' && sftpEntry?.sessionEndpoint && !sftpEntry.sftp) {
      await sftpEntry.connectRemote()
    }
    if (!sftpEntry?.sftp) {
      throw new Error(`SFTP not initialized for tab "${resolvedTabId}". Open the SFTP panel first.`)
    }
    return { sftp: sftpEntry.sftp, tab, tabId: resolvedTabId }
  },

  async mcpSftpList (args: McpSftpPathArgs) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    const list = await sftp.list(remotePath)
    return { tabId, host: tab.host, path: remotePath, list }
  },

  async mcpSftpStat (args: McpSftpPathArgs) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    const stat = await sftp.stat(remotePath)
    return { tabId, host: tab.host, path: remotePath, stat }
  },

  async mcpSftpReadFile (args: McpSftpPathArgs) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    const content = await sftp.readFile(remotePath)
    return { tabId, host: tab.host, path: remotePath, content }
  },

  async mcpSftpDel (args: McpSftpPathArgs) {
    const { sftp, tab, tabId } = await window.store.mcpGetSshSftpRef(args.tabId)
    const remotePath = args.remotePath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    // Serialized stats carry a boolean, native stats expose a method.
    const stat: { isDirectory?: boolean | (() => boolean) } = await sftp.stat(remotePath)
    const isDirectory = typeof stat.isDirectory === 'function'
      ? stat.isDirectory()
      : !!stat.isDirectory
    if (isDirectory) {
      await sftp.rmdir(remotePath)
    } else {
      await sftp.rm(remotePath)
    }
    return { success: true, tabId, host: tab.host, path: remotePath, type: isDirectory ? 'directory' : 'file' } as const
  },

  // ==================== File Transfer APIs ====================

  // A transfer asked for by an MCP client is not the same thing as one asked
  // for by the human in front of the machine: the client may be acting on
  // instructions hidden in a file it was just asked to summarise. So:
  //
  //   1. a destination that the host executes (shell rc, ssh trust store,
  //      autostart) or a source that holds credentials always asks first, and
  //      so does any folder transfer, whose descendants can be either;
  //   2. whitelist mode asks for every transfer;
  //   3. an overwrite falls through to the ordinary transfer conflict dialog,
  //      because no resolution policy is attached to the transfer item;
  //   4. only `autoConfirmTransfers` (off by default) attaches that policy,
  //      and never for a path covered by 1.
  //
  // Returns the per-transfer `resolvePolicy` to attach, or null.
  async mcpApproveTransfer (spec: McpTransferSpec, transferOptions?: McpTransferPolicy) {
    const options = transferOptions || {}
    const verdict = decideTransferApproval({
      direction: spec.direction,
      fromPath: spec.direction === 'upload' ? spec.fromPath : undefined,
      toPath: spec.toPath,
      strict: !!options.strict,
      homeDir: window.pre && window.pre.homeOrTmp,
      isDirectory: !!spec.isDirectory
    })
    const sensitive = verdict.reasons.some(reason => reason.code !== 'strict-mode')
    if (verdict.requireApproval) {
      const { default: confirmMcpTransfer } = await import('../components/common/mcp-transfer-approval')
      const approved = await confirmMcpTransfer({
        direction: spec.direction,
        fromPath: spec.fromPath,
        toPath: spec.toPath,
        reasons: verdict.reasons,
        host: spec.host
      })
      if (!approved) {
        const source = Array.isArray(spec.fromPath) ? JSON.stringify(spec.fromPath) : spec.fromPath
        throw new Error(
          `MCP ${spec.direction} refused by the user: ${source} -> ${spec.toPath}`
        )
      }
    }
    if (!options.autoConfirm || sensitive) {
      return null
    }
    const { conflictPolicy = 'mergeOrOverwriteAll' } = spec
    return normalizeConflictPolicy(conflictPolicy)
  },

  async mcpSftpUpload (args: McpSftpTransferArgs, transferOptions?: McpTransferPolicy) {
    const { store } = window
    const { sftp, tab, tabId } = await store.mcpGetSshSftpRef(args.tabId)
    const localPath = args.localPath
    const remotePath = args.remotePath
    if (!localPath) {
      throw new Error('localPath is required')
    }
    if (!remotePath) {
      throw new Error('remotePath is required')
    }

    const fromFile = await getLocalFileInfo(localPath)
    const destination = fromFile.isDirectory
      ? null
      : await getRemoteFileInfo(sftp, remotePath).catch(() => null)
    const toPath = destination?.isDirectory
      ? `${remotePath.endsWith('/') ? remotePath : remotePath + '/'}${window.pre.basename(localPath)}`
      : remotePath
    const transferItem: QueuedTransfer = {
      host: tab.host,
      tabType: tab.type || 'ssh',
      typeFrom: 'local',
      typeTo: 'remote',
      fromPath: localPath,
      toPath,
      fromFile: {
        ...fromFile,
        host: tab.host,
        tabType: tab.type || 'ssh',
        tabId,
        title: tab.title
      },
      id: uid(),
      title: tab.title,
      tabId,
      operation: ''
    }

    const resolvePolicy = await store.mcpApproveTransfer({
      direction: 'upload',
      fromPath: localPath,
      toPath,
      isDirectory: !!fromFile.isDirectory,
      conflictPolicy: args.conflictPolicy,
      host: tab.host
    }, transferOptions)
    if (resolvePolicy) {
      transferItem.resolvePolicy = resolvePolicy
    }

    if (!store.addTransferList([transferItem])) throw new Error('File transfer tab unavailable')

    return {
      success: true,
      message: `Upload started: ${localPath} → ${tab.host}:${toPath}`,
      transferId: transferItem.id,
      tabId
    } as const
  },

  async mcpSftpDownload (args: McpSftpTransferArgs, transferOptions?: McpTransferPolicy) {
    const { store } = window
    const { sftp, tab, tabId } = await store.mcpGetSshSftpRef(args.tabId) // sftp used for getRemoteFileInfo
    const remotePath = args.remotePath
    const localPath = args.localPath
    if (!remotePath) {
      throw new Error('remotePath is required')
    }
    if (!localPath) {
      throw new Error('localPath is required')
    }

    const fromFile = await getRemoteFileInfo(sftp, remotePath)
    const transferItem: QueuedTransfer = {
      host: tab.host,
      tabType: tab.type || 'ssh',
      typeFrom: 'remote',
      typeTo: 'local',
      fromPath: remotePath,
      toPath: localPath,
      fromFile: {
        ...fromFile,
        id: uid(),
        isSymbolicLink: false
      },
      id: uid(),
      title: tab.title,
      tabId
    }

    const resolvePolicy = await store.mcpApproveTransfer({
      direction: 'download',
      fromPath: remotePath,
      toPath: localPath,
      isDirectory: !!fromFile.isDirectory,
      conflictPolicy: args.conflictPolicy,
      host: tab.host
    }, transferOptions)
    if (resolvePolicy) {
      transferItem.resolvePolicy = resolvePolicy
    }

    if (!store.addTransferList([transferItem])) throw new Error('File transfer tab unavailable')

    return {
      success: true,
      message: `Download started: ${tab.host}:${remotePath} → ${localPath}`,
      transferId: transferItem.id,
      tabId
    } as const
  },

  // ==================== Transfer List/History APIs ====================

  mcpSftpTransferList (): FileTransfer[] {
    return deepCopy(window.store.fileTransfers)
  },

  mcpSftpTransferHistory (): TransferHistory[] {
    return deepCopy(window.store.transferHistory)
  }
}
