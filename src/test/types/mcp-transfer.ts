import confirmMcpTransfer from '../../client/components/common/mcp-transfer-approval'
import { prepareZmodem, startZmodem, zmodemCommand } from '../../client/store/mcp-zmodem.ts'

const { store } = window
const path = { remotePath: '/remote/file' }
const transfer = { ...path, localPath: '/local/file' }
const policy = { strict: true, autoConfirm: false }
const spec = { direction: 'download', fromPath: path.remotePath, toPath: transfer.localPath } as const

store.mcpGetSshSftpRef().then(({ sftp }) => sftp.readFile(path.remotePath) satisfies Promise<string>)
store.mcpSftpList(path).then(({ list }) => list[0].name.toUpperCase())
store.mcpSftpStat(path).then(({ stat }) => stat.size?.toFixed())
store.mcpSftpReadFile(path).then(({ content }) => content.toUpperCase())
store.mcpSftpDel(path).then(({ type }) => type satisfies 'directory' | 'file')
store.mcpSftpUpload({ ...transfer, conflictPolicy: 'renameAll' }, policy).then(result => result.transferId.toUpperCase())
store.mcpSftpDownload(transfer, policy).then(result => result.tabId.toUpperCase())
store.mcpSftpTransferHistory()[0].finishTime.toFixed()
store.mcpApproveTransfer(spec, policy) satisfies Promise<'renameAll' | 'mergeOrOverwriteAll' | null>
confirmMcpTransfer({ ...spec, reasons: [{ code: 'strict-mode', path: '' }] }) satisfies Promise<boolean>

// @ts-expect-error A local path cannot stand in for the remote path.
store.mcpSftpList({ localPath: '/folder' })
// @ts-expect-error Transfers require a local path.
store.mcpSftpUpload(path, policy)
// @ts-expect-error Conflict policies are restricted to the widget schema.
store.mcpSftpDownload({ ...transfer, conflictPolicy: 'skip' })
// @ts-expect-error Approval settings are separate from the caller-provided paths.
store.mcpSftpUpload({ ...transfer, autoConfirm: true })
// @ts-expect-error Pending transfers do not have a finish time.
store.mcpSftpTransferList()[0].finishTime.toFixed()
// @ts-expect-error Only reasons from the guard belong in the approval dialog.
confirmMcpTransfer({ ...spec, reasons: [{ code: 'approved', path: '' }] })

const upload = { files: ['file'] }
const download = { remoteFiles: ['file'], saveFolder: '/downloads' }
const prepared = await prepareZmodem({ ...download, direction: 'download', protocol: 'trzsz' })
const approval = { ...policy, approvedCommand: prepared.command, expiresAt: Date.now() + 30000 }
startZmodem('download', { ...download, tabId: prepared.tabId, protocol: 'trzsz' }, approval)
zmodemCommand('upload', upload, 'bash') satisfies string

// @ts-expect-error A download requires a destination folder.
prepareZmodem({ direction: 'download', remoteFiles: ['file'] })
// @ts-expect-error Only rzsz and trzsz are supported.
prepareZmodem({ ...upload, direction: 'upload', protocol: 'sftp' })
// @ts-expect-error Command preparation must use the direction's file list.
zmodemCommand('download', upload, 'sh')
// @ts-expect-error The start request must use a pinned tab.
startZmodem('upload', upload, approval)
// @ts-expect-error The approved command must have an expiry.
startZmodem('upload', { ...upload, tabId: 'one' }, { approvedCommand: 'rz' })
// @ts-expect-error Upload arguments cannot be used to start a download.
startZmodem('download', { ...upload, tabId: 'one' }, approval)
