import type { SftpCall, SftpOperations, TransferDirection, TransferHandle, TransferOptions } from '../../types/sftp'

/**
 * Operations can be passed directly to callers, e.g. as the selected
 * local or remote mkdir function. Keep their connection in the closure.
 */
export function createOperations (
  call: SftpCall,
  transfer: (type: TransferDirection, options: TransferOptions) => Promise<TransferHandle>
): SftpOperations {
  return {
    connect: (...args) => call('connect', args),
    list: (...args) => call('list', args),
    listPage: (...args) => call('listPage', args),
    acceptDirectory: (...args) => call('acceptDirectory', args),
    discardDirectory: (...args) => call('discardDirectory', args),
    download: options => transfer('download', options),
    upload: options => transfer('upload', options),
    mkdir: (...args) => call('mkdir', args),
    getFolderSize: (...args) => call('getFolderSize', args),
    getHomeDir: (...args) => call('getHomeDir', args),
    rmdir: (...args) => call('rmdir', args),
    stat: (...args) => call('stat', args),
    lstat: (...args) => call('lstat', args),
    chmod: (...args) => call('chmod', args),
    rename: (...args) => call('rename', args),
    rm: (...args) => call('rm', args),
    touch: (...args) => call('touch', args),
    readlink: (...args) => call('readlink', args),
    realpath: (...args) => call('realpath', args),
    mv: (...args) => call('mv', args),
    cp: (...args) => call('cp', args),
    readFile: (...args) => call('readFile', args),
    uploadClipboardImage: (...args) => call('uploadClipboardImage', args),
    writeFile: (...args) => call('writeFile', args),
    openWithDefaultApp: (...args) => call('openWithDefaultApp', args)
  }
}
