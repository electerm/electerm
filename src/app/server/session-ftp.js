const { FTPError, FileType } = require('basic-ftp')
const FtpClientWrapper = require('./ftp-client')
const { ftpAccount } = require('./file-route')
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

// path.resolve drops a final slash or "/.", even when the entry is a file.
const directoryOnly = /(?:^|\/)\.?$/

// Code 550 also covers permission errors and missing paths. Accept only
// explicit directory replies, including the Node FTP server's rmdir error.
const directoryNotEmpty = /^directory not empty\.?$/i

function removalReason (error, remotePath, client) {
  if (!(error instanceof FTPError) || error.code !== 550 || !error.message.startsWith('550 ')) throw error
  const text = error.message.slice(4)
  // Non-UTF-8 control replies still contain the encoded command path.
  const prefix = (client.encodeString?.(remotePath) ?? remotePath) + ': '
  const reason = text.startsWith(prefix) ? text.slice(prefix.length) : text
  const match = /^ENOTEMPTY: directory not empty, rmdir '([^\r\n]+)'$/i.exec(reason)
  if (!match) return reason

  // Node reports its local path, including the server root. A different
  // suffix can mean it resolved a link to another folder.
  const local = client.decodeString?.(match[1]) ?? match[1]
  const reported = /^(?:[a-z]:\\|\\\\)/i.test(local) ? local.replaceAll('\\', '/') : local
  const expected = '/' + remotePath.split('/').filter(part => part && part !== '.').join('/')
  if (!reported.endsWith(expected)) throw error
  return 'Directory not empty'
}

async function listedEntry (remotePath, client, optional = false) {
  const parent = path.dirname(remotePath)
  const name = path.basename(remotePath)
  const list = await client.list(parent)
  const item = list.find(item => item.name === name)
  if (!item && !optional) throw new Error(`stat failed: ${name} not found in ${parent}`)
  if (!item && list.some(item => item.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`Cannot copy to an ambiguous FTP name: ${remotePath}`)
  }
  return item
}

// PWD must be restored before reusing the connection.
async function canEnterDirectory (remotePath, client) {
  const currentPath = await client.pwd()
  try {
    await client.cd(remotePath)
  } catch (error) {
    if (error instanceof FTPError && error.code === 550) return false
    throw error
  }
  await client.cd(currentPath)
  return true
}

// FTP PWD can report a logical path through a link. Check the components
// where the two paths diverge before creating anything under the source.
async function copyDestination (base, remotePath, client) {
  if (remotePath === '/') return { type: FileType.Directory }
  let current = base
  for (const name of path.relative(base, remotePath).split('/')) {
    current = path.join(current, name)
    let item
    try {
      item = await listedEntry(current, client, true)
    } catch (error) {
      // Accounts can have access to a subtree without LIST on its ancestors.
      // The source entry was checked separately. Always require the final
      // destination lookup, and finish planning the entire tree before writes.
      if (current !== remotePath && error instanceof FTPError && error.code === 550) continue
      throw error
    }
    if (!item) {
      // Some servers omit hidden links even when they accept CWD.
      if (await canEnterDirectory(current, client)) {
        throw new Error(`Cannot copy through an unlisted FTP directory: ${current}`)
      }
      return
    }
    if (item.type === FileType.SymbolicLink) {
      throw new Error(`Cannot copy through an FTP link: ${current}`)
    }
    if (current === remotePath) return item
    if (item.type !== FileType.Directory) throw new Error(`Cannot confirm directory: ${current}`)
  }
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
    this.account = {
      ...ftpAccount(this.initOptions),
      canOpenFile: true
    }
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
    // Collapsing ".." across a link could change which entry is copied.
    if (!from || !to || from.split('/').includes('..') || to.split('/').includes('..')) {
      throw new Error('Cannot copy an empty path or a path containing ".."')
    }
    return this.withOperationClient(async sourceClient => {
      const cwd = path.isAbsolute(from) && path.isAbsolute(to) ? '/' : await sourceClient.pwd()
      const source = path.resolve(cwd, from)
      const dest = path.resolve(cwd, to)
      if (source === '/' || dest === source || dest.startsWith(source + '/')) {
        throw new Error(`Cannot copy ${source} into itself: ${dest}`)
      }
      const item = await listedEntry(source, sourceClient)
      if (directoryOnly.test(from) && item.type !== FileType.Directory) {
        throw new Error(`Cannot copy: expected a directory at ${from}`)
      }
      // A real directory inside a linked folder is a valid source. Only
      // inspect the destination ancestors that could redirect a tree copy.
      let base = path.dirname(dest)
      if (item.type === FileType.Directory) {
        base = path.dirname(source)
        while (base !== '/' && !dest.startsWith(base + '/')) base = path.dirname(base)
      }
      let target = dest
      let existing = await copyDestination(base, dest, sourceClient)
      if (directoryOnly.test(to) && (existing?.type ?? item.type) !== FileType.Directory) {
        throw new Error(`Cannot copy: expected a directory at ${to}`)
      }
      if (existing?.type === FileType.Directory) {
        target = path.join(dest, path.basename(source))
        if (target === source) throw new Error(`Cannot copy ${source} onto itself`)
        existing = await copyDestination(dest, target, sourceClient)
      }
      if (existing && item.type !== FileType.Directory && path.basename(source) === path.basename(target)) {
        const sourceParent = await this.realpath(path.dirname(source), sourceClient)
        const targetParent = await this.realpath(path.dirname(target), sourceClient)
        if (sourceParent === targetParent) throw new Error(`Cannot copy ${source} onto itself`)
      }
      // Finish discovering the source before creating any output. Even if
      // the server aliases the destination, it cannot grow the traversal.
      const plan = []
      await this.planCopy(source, target, item, existing, sourceClient, plan)
      return this.withOperationClient(async targetClient => {
        for (const { from, to } of plan) {
          if (from) await this.copyFile(from, to, sourceClient, targetClient)
          else await this.ensureDirSafe(to, targetClient)
        }
        return 1
      })
    })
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

  async planCopy (from, to, item, existing, client, plan) {
    if (existing?.type === FileType.SymbolicLink) {
      throw new Error(`Cannot copy through an FTP link: ${to}`)
    }
    if (item.type === FileType.SymbolicLink && await canEnterDirectory(from, client)) {
      throw new Error(`Cannot copy an FTP directory link: ${from}`)
    }
    const directory = item.type === FileType.Directory
    if (existing && directory !== (existing.type === FileType.Directory)) {
      throw new Error(`Cannot copy over a different FTP entry type: ${to}`)
    }
    if (!directory) {
      plan.push({ from, to })
      return
    }
    const children = new Map()
    const foldedNames = new Set()
    if (existing) {
      for (const child of await client.list(to)) {
        children.set(child.name, child)
        foldedNames.add(child.name.toLowerCase())
      }
    } else {
      plan.push({ to })
    }
    for (const child of await client.list(from)) {
      const { name } = child
      const target = path.join(to, name)
      if (existing && !children.has(name)) {
        if (foldedNames.has(name.toLowerCase()) || (child.type === FileType.Directory && await canEnterDirectory(target, client))) {
          throw new Error(`Cannot copy to an ambiguous FTP name: ${target}`)
        }
      }
      await this.planCopy(path.join(from, name), target, child, children.get(name), client, plan)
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

  // Some servers list links as directories. DELE can unlink them without
  // following them. Never descend just because that operation failed.
  async removeDirectoryRecursively (remotePath, client) {
    try {
      await client.remove(remotePath)
      return
    } catch (err) {
      const reason = removalReason(err, remotePath, client)
      if (!/^Is a directory\.?$/i.test(reason) && !directoryNotEmpty.test(reason)) throw err
    }

    // RMD removes an empty folder without listing it. Only an explicit
    // nonempty-directory response permits visiting the children.
    try {
      await client.removeEmptyDir(remotePath)
      return
    } catch (err) {
      if (!directoryNotEmpty.test(removalReason(err, remotePath, client))) throw err
    }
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
    await this.withOperationClient(async client => {
      if (await client.hasEntry(remotePath)) {
        throw new Error(`File already exists: ${remotePath}`)
      }
      // FTP has no exclusive create. An empty APPE preserves unlisted files
      // and files created since the checks. Never fall back to STOR.
      await client.appendFrom(Readable.from([]), remotePath)
    })
    return 1
  }

  async mkdir (remotePath) {
    await this.withOperationClient(client => client.ensureDir(remotePath))
    return 1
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
          ? await canEnterDirectory(remotePath, currentClient)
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
