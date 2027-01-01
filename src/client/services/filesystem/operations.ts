import type { FileCommands, FileOperations, FileRequest } from '../../types/filesystem'

export function createOperations (
  request: (message: FileRequest) => Promise<unknown>,
  capabilities?: readonly string[]
): Partial<FileOperations> {
  // The transport multiplexes replies. Keep each command's args and response paired here.
  const call = <K extends keyof FileCommands> (func: K, args: Parameters<FileCommands[K]>) =>
    request({ action: 'fs', args, func } as FileRequest) as Promise<ReturnType<FileCommands[K]>>
  const operations: FileOperations = {
    run: (...args) => call('run', args),
    runWinCmd: (...args) => call('runWinCmd', args),
    access: (...args) => call('access', args),
    statAsync: (...args) => call('statAsync', args),
    lstatAsync: (...args) => call('lstatAsync', args),
    cp: (...args) => call('cp', args),
    mv: (...args) => call('mv', args),
    mkdir: (...args) => call('mkdir', args),
    touch: (...args) => call('touch', args),
    chmod: (...args) => call('chmod', args),
    rename: (...args) => call('rename', args),
    unlink: (...args) => call('unlink', args),
    rmrf: (...args) => call('rmrf', args),
    readdirAsync: (...args) => call('readdirAsync', args),
    readdirStatAsync: (...args) => call('readdirStatAsync', args),
    readFile: (...args) => call('readFile', args),
    readFileAsBase64: (...args) => call('readFileAsBase64', args),
    writeFile: (...args) => call('writeFile', args),
    openFile: (...args) => call('openFile', args),
    exists: (...args) => call('exists', args),
    readdir: (...args) => call('readdir', args),
    realpath: (...args) => call('realpath', args),
    statCustom: (...args) => call('statCustom', args),
    openCustom: (...args) => call('openCustom', args),
    readCustom: (...args) => call('readCustom', args),
    closeCustom: (...args) => call('closeCustom', args),
    writeCustom: (...args) => call('writeCustom', args),
    publishFile: (...args) => call('publishFile', args),
    getFolderSize: (...args) => call('getFolderSize', args),
    generateSshKeyPair: (...args) => call('generateSshKeyPair', args),
    saveIconFromUrl: (...args) => call('saveIconFromUrl', args)
  }

  // Older web hosts omit operations such as readdirStatAsync. The file
  // panel checks for their presence to select the compatible implementation.
  const supported = new Set(capabilities)
  for (const name of Object.keys(operations) as (keyof FileOperations)[]) {
    if (!supported.has(name)) delete operations[name]
  }
  return operations
}
