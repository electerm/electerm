const { FTPError, FileType } = require('basic-ftp')
const FtpClientWrapper = require('./ftp-client')
const { RemoteFileCopies } = require('./open-remote-file')
const { TerminalBase } = require('./session-base')
const { commonExtends } = require('./session-common')
const { readRemoteFile, writeRemoteFile } = require('./ftp-file')
const { Readable, PassThrough } = require('stream')
const { posix: path } = require('path')
const globalState = require('./global-state')

const fileTypes = {
  [FileType.Directory]: 'd',
  [FileType.SymbolicLink]: 'l'
}

async function listedEntry (remotePath, client) {
  const parent = path.dirname(remotePath)
  const name = path.basename(remotePath)
  const list = await client.list(parent)
  const item = list.find(item => item.name === name)
  if (!item) throw new Error(`stat failed: ${name} not found in ${parent}`)
  return item
}

function getFileTimes (item, date = item.modifiedAt) {
  const ms = date?.getTime()
  return Number.isFinite(ms)
    ? { modifyTime: ms }
    : { rawModifyTime: item.rawModifiedAt || undefined }
}

class Ftp extends TerminalBase {
  openCopies = new RemoteFileCopies()

  constructor (initOptions) {
    super({
      ...initOptions,
      type: 'ftp' // Explicitly set the type
    })
    this.transfers = {}
  }

  getClientAccessOptions (initOptions = this.initOptions) {
    return {
      host: initOptions.host,
      port: initOptions.port || 21,
      user: initOptions.user,
      password: initOptions.password,
      secure: initOptions.secure,
      proxy: initOptions.proxy,
      readyTimeout: initOptions.readyTimeout
    }
  }

  async createConnectedClient (initOptions = this.initOptions) {
    const client = new FtpClientWrapper(initOptions)
    client.verbose = initOptions.debug
    client.setEncoding(initOptions.encode || 'utf-8')
    try {
      await client.access(this.getClientAccessOptions(initOptions))
    } catch (err) {
      await client.close().catch(() => {})
      throw err
    }
    return client
  }

  async createOperationClient () {
    return this.createConnectedClient()
  }

  async withOperationClient (handler, client) {
    if (client) {
      return handler(client)
    }
    const operationClient = await this.createOperationClient()
    try {
      return await handler(operationClient)
    } finally {
      await operationClient.close().catch(() => {})
    }
  }

  async testConnection () {
    const client = await this.createConnectedClient()
    await client.close().catch(() => {})
    return true
  }

  async connect (initOptions, { returnAccount } = {}) {
    this.initOptions = {
      ...this.initOptions,
      ...initOptions
    }
    await this.testConnection()
    globalState.setSession(this.pid, this)
    this.account = { username: this.initOptions.user ?? 'anonymous', canOpenFile: true }
    return returnAccount ? this.account : 'ok'
  }

  kill () {
    this.openCopies.close()
    Object.values(this.transfers).forEach(transfer => {
      transfer?.destroy?.()
    })
    this.transfers = {}
    super.onEndConn()
  }

  async getHomeDir () {
    return this.withOperationClient(client => client.pwd())
  }

  async rmdir (remotePath) {
    const target = remotePath.replace(/\/+$/, '')
    if (!target || /(?:^|\/)\.{1,2}$/.test(target)) {
      throw new Error(`Invalid directory path: ${remotePath}`)
    }
    await this.withOperationClient(async client => {
      // Only the parent listing describes the entry without following a link.
      const item = await listedEntry(target, client)
      if (item.type === FileType.SymbolicLink) return this.rm(target, client)
      if (item.type !== FileType.Directory) throw new Error(`Cannot confirm directory: ${target}`)
      return this.removeDirectoryRecursively(target, client)
    })
    return 1
  }

  async mv (from, to) {
    await this.rename(from, to)
    return 1
  }

  async cp (from, to) {
    const sourceStat = await this.stat(from)
    if (sourceStat.isDirectory && sourceStat.isSymbolicLink) {
      throw new Error(`Cannot copy an FTP directory link: ${from}`)
    }
    const targetStat = await this.tryStat(to)
    const targetPath = targetStat?.isDirectory
      ? path.join(to, path.basename(from))
      : to
    if (sourceStat.isDirectory) {
      const source = path.normalize(from).replace(/\/+$/, '')
      const target = path.normalize(targetPath)
      if (targetStat?.isSymbolicLink || target === source || target.startsWith(source + '/')) {
        throw new Error(`Cannot copy ${from} into itself or through a link: ${targetPath}`)
      }
    }
    const sourceClient = await this.createOperationClient()
    const targetClient = await this.createOperationClient()

    try {
      if (sourceStat.isDirectory) {
        await this.copyDirectory(from, targetPath, sourceClient, targetClient)
      } else {
        await this.copyFile(from, targetPath, sourceClient, targetClient)
      }
      return 1
    } finally {
      await sourceClient.close().catch(() => {})
      await targetClient.close().catch(() => {})
    }
  }

  async tryStat (remotePath, client) {
    try {
      return await this.stat(remotePath, client)
    } catch (error) {
      return null
    }
  }

  async ensureDirSafe (remotePath, client) {
    const currentPath = await client.pwd()
    try {
      await client.ensureDir(remotePath)
    } finally {
      if (currentPath) {
        await client.cd(currentPath).catch(() => {})
      }
    }
  }

  async copyDirectory (sourcePath, targetPath, sourceClient, targetClient) {
    await this.ensureDirSafe(targetPath, targetClient)
    const list = await this.list(sourcePath, sourceClient)
    for (const item of list) {
      const nextSourcePath = path.join(sourcePath, item.name)
      const nextTargetPath = path.join(targetPath, item.name)
      if (item.type === 'd') {
        await this.copyDirectory(nextSourcePath, nextTargetPath, sourceClient, targetClient)
      } else {
        await this.copyFile(nextSourcePath, nextTargetPath, sourceClient, targetClient)
      }
    }
  }

  async copyFile (sourcePath, targetPath, sourceClient, targetClient) {
    const transferStream = new PassThrough()
    const downloadPromise = sourceClient.downloadTo(transferStream, sourcePath)
      .catch(error => {
        transferStream.destroy(error)
        throw error
      })
    const uploadPromise = targetClient.uploadFrom(transferStream, targetPath)
      .catch(error => {
        transferStream.destroy(error)
        throw error
      })

    await Promise.all([downloadPromise, uploadPromise])
  }

  async removeDirectoryRecursively (remotePath, client) {
    const contents = await this.list(remotePath, client)
    for (const item of contents) {
      const itemPath = `${remotePath}/${item.name}`
      if (item.type === 'd') {
        await this.removeDirectoryRecursively(itemPath, client)
      } else {
        await this.rm(itemPath, client)
      }
    }
    await this.rmFolder(remotePath, client)
  }

  async touch (remotePath) {
    const emptyStream = new Readable({
      read () {
        this.push(null)
      }
    })
    await this.withOperationClient(client => client.uploadFrom(emptyStream, remotePath))
    return 1
  }

  async mkdir (remotePath) {
    await this.withOperationClient(client => client.ensureDir(remotePath))
    return 1
  }

  // A listing names a link, but not whether it leads to a folder.
  async isFolderLink (remotePath, client) {
    const currentPath = await client.pwd()
    try {
      await client.cd(remotePath)
    } catch (error) {
      if (error instanceof FTPError) return false
      throw error
    }
    await client.cd(currentPath)
    return true
  }

  async stat (remotePath, client) {
    return this.withOperationClient(async currentClient => {
      const item = await listedEntry(remotePath, currentClient)
      const isSymbolicLink = item.type === FileType.SymbolicLink
      return {
        size: item.size,
        ...getFileTimes(item, item.modifiedAt ?? await currentClient.lastMod(remotePath)),
        mode: 0o777, // Default permissions since FTP doesn't provide this
        isSymbolicLink,
        isDirectory: isSymbolicLink
          ? await this.isFolderLink(remotePath, currentClient)
          : item.type === FileType.Directory
      }
    }, client)
  }

  async readlink (remotePath) {
    return remotePath
  }

  async realpath (remotePath, client) {
    return this.withOperationClient(async currentClient => {
      const currentPath = await currentClient.pwd()
      await currentClient.cd(remotePath)
      const realPath = await currentClient.pwd()
      await currentClient.cd(currentPath)
      return realPath
    }, client)
  }

  async lstat (remotePath, client) {
    return this.stat(remotePath, client)
  }

  async chmod () {
    // FTP doesn't support chmod
    return 1
  }

  async rename (remotePath, remotePathNew) {
    await this.withOperationClient(client => client.rename(remotePath, remotePathNew))
    return 1
  }

  async rmFolder (remotePath, client) {
    // basic-ftp's removeDir would traverse and delete any new contents again.
    await this.withOperationClient(currentClient => currentClient.removeEmptyDir(remotePath), client)
    return 1
  }

  async rm (remotePath, client) {
    await this.withOperationClient(currentClient => currentClient.remove(remotePath), client)
    return 1
  }

  async list (remotePath, client) {
    return this.withOperationClient(async currentClient => {
      const list = await currentClient.list(remotePath)
      return list.map(item => ({
        type: fileTypes[item.type] || '-',
        name: item.name,
        size: item.size,
        ...getFileTimes(item),
        mode: 0o777, // Default permissions since FTP doesn't provide this
        rights: {
          user: 'rwx',
          group: 'rwx',
          other: 'rwx'
        },
        owner: 'owner',
        group: 'group'
      }))
    }, client)
  }

  async readFile (remotePath, client) {
    return this.withOperationClient(currentClient => readRemoteFile(currentClient, remotePath), client)
  }

  async openWithDefaultApp (remotePath, name) {
    return this.openCopies.open(name, output =>
      this.withOperationClient(client => client.downloadTo(output, remotePath))
    )
  }

  async writeFile (remotePath, str, mode, client) {
    return this.withOperationClient(currentClient => {
      return writeRemoteFile(currentClient, remotePath, str, mode)
    }, client)
  }

  async getFolderSize (folderPath, client) {
    let size = 0
    let count = 0
    const processDir = async (dirPath) => {
      const list = await this.list(dirPath, client)
      for (const item of list) {
        if (item.type === 'd') {
          await processDir(`${dirPath}/${item.name}`)
        } else {
          size += item.size
          count++
        }
      }
    }
    return this.withOperationClient(async currentClient => {
      client = currentClient
      await processDir(folderPath)
      return { size, count }
    }, client)
  }
}

exports.Ftp = commonExtends(Ftp)
exports.test = options => new Ftp(options).testConnection()
exports.session = async options => {
  const session = new Ftp(options)
  await session.connect()
  return session
}
