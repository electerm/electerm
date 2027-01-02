/**
 * terminal/sftp/serial class
 */
const { sftpFileRoute } = require('./file-route')
const {
  readRemoteFile,
  writeRemoteFile
} = require('./sftp-file')
const { promisify } = require('util')
const { randomUUID } = require('crypto')
const { RemoteFileCopies } = require('./open-remote-file')
const { pipeline: streamPipeline } = require('node:stream/promises')
const generate = require('../common/uid')
const { commonExtends } = require('./session-common.js')
const { TerminalBase } = require('./session-base.js')
const {
  getSizeCount,
  getSizeCountWin
} = require('../common/get-folder-size-and-file-count.js')
const globalState = require('./global-state')
const { openFileSubsystem, checkFileExec, SftpHandshakeError } = require('./session-ssh/file-subsystem')

const modeDirectoryMask = 0o170000
const modeDirectoryValue = 0o040000
const modeSymbolicValue = 0o120000

function fileItems (list) {
  const reg = /-/g
  return list.map(item => {
    const {
      filename,
      longname = '',
      attrs = {}
    } = item
    const {
      size, mtime, atime, uid, gid, mode
    } = attrs
    // trust mode type bits first, longname may be filename only on some servers
    const typeByMode = typeof mode === 'number'
      ? {
          [modeDirectoryValue]: 'd',
          [modeSymbolicValue]: 'l'
        }[mode & modeDirectoryMask]
      : undefined
    // from https://github.com/jyu213/ssh2-sftp-client/blob/master/src/index.js
    return {
      type: typeByMode || longname.substr(0, 1) || '-',
      name: filename,
      size,
      modifyTime: Number.isFinite(mtime) ? mtime * 1000 : undefined,
      accessTime: Number.isFinite(atime) ? atime * 1000 : undefined,
      mode,
      rights: {
        user: longname.substr(1, 3).replace(reg, ''),
        group: longname.substr(4, 3).replace(reg, ''),
        other: longname.substr(7, 3).replace(reg, '')
      },
      owner: uid,
      group: gid
    }
  })
}

class Sftp extends TerminalBase {
  openCopies = new RemoteFileCopies()

  async connect (initOptions, { returnAccount } = {}) {
    const result = await this.remoteInitSftp(initOptions)
    if (!returnAccount) return result
    // Replacing a partial listing briefly needs two open directories.
    const listPage = !this.isSshFsFallback && Number(this.sftp.maxOpenHandles) !== 1
    return { username: this.client.config.username, fileRoute: this.fileRoute, listPage, discardDirectory: listPage, canOpenFile: !this.isSshFsFallback }
  }

  applySshFsOverride = (sshFs) => {
    sshFs.isSshFsFallback = true
    this.sftp = sshFs
    this.isSshFsFallback = true
    const proto = Object.getPrototypeOf(sshFs)
    const keys = Object.getOwnPropertyNames(proto)
    for (const method of keys) {
      if (method === 'constructor' || method === 'touch') {
        continue
      }
      if (typeof sshFs[method] === 'function') {
        this[method] = sshFs[method].bind(sshFs)
      }
    }
  }

  initSshFsFallback = (conn) => {
    const { SshFs } = require('ssh2-scp')
    const opts = {}
    const encode = this.initOptions?.encode || 'utf8'
    if (encode !== 'utf8') {
      opts.encoding = encode
      opts.iconv = require('iconv-lite')
    }
    const sshFs = new SshFs(conn, opts)
    this.applySshFsOverride(sshFs)
  }

  async remoteInitSftp (initOptions) {
    if (this.closed) throw new Error('SFTP session closed')
    this.initOptions = initOptions
    this.transfers = {}
    const { terminalId } = initOptions
    const terminalInst = globalState.getSession(terminalId)
    const conn = terminalInst?.sessionChannels?.client || terminalInst?.conn
    if (!conn) throw new Error('SSH session disconnected')
    this.client = conn
    this.enableSsh = initOptions.enableSsh
    this.opening = new AbortController()
    const timeout = Number(initOptions.readyTimeout) > 0 ? Number(initOptions.readyTimeout) : 15000
    let sftp
    try {
      sftp = await openFileSubsystem(conn, timeout, this.opening.signal)
    } catch (err) {
      if (this.closed || initOptions.requireSftp) throw err
      if (err instanceof SftpHandshakeError) {
        if (globalState.getSession(terminalId) !== terminalInst) throw new Error('SSH session disconnected')
        try {
          await checkFileExec(conn, timeout, this.opening.signal)
        } catch {
          throw err
        }
        if (this.closed) throw err
      }
    } finally {
      this.opening = null
    }

    // A reconnect can reuse the tab ID while the subsystem or exec probe is pending.
    if (this.closed || globalState.getSession(terminalId) !== terminalInst) {
      sftp?.end()
      throw new Error(this.closed ? 'SFTP session closed' : 'SSH session disconnected')
    }
    if (sftp) this.sftp = sftp
    else this.initSshFsFallback(conn)
    const encode = sftp ? conn.config.encode : initOptions.encode
    this.fileRoute = sftpFileRoute(terminalInst.sshRoute, encode, !sftp)
    globalState.setSession(this.pid, this)
    return 'ok'
  }

  kill () {
    if (this.closed) return
    this.closed = true
    this.openCopies.close()
    this.opening?.abort()
    for (const task of this.handleQueue.splice(0)) task.reject(new Error('SFTP session closed'))
    this.closeDirectory(this.pendingDirectory)
    this.closeDirectory(this.directory)
    const keys = Object.keys(this.transfers || {})
    for (const k of keys) {
      const jj = this.transfers[k]
      jj && jj.destroy && jj.destroy()
      delete this.transfers[k]
    }
    this.sftp && this.sftp.end && this.sftp.end()
    delete this.sftp
    delete this.initOptions
    this.onEndConn()
  }

  escapePosixPath = (value) => {
    return `"${String(value).replace(/["\\$`]/g, '\\$&')}"`
  }

  // Remote Windows commands carry paths base64-encoded inside a fixed
  // PowerShell script, never as raw text in the command line. The base64
  // alphabet contains no cmd.exe or PowerShell metacharacters, so a
  // hostile file name (e.g. from a remote directory listing) cannot break
  // out of the -Command "..." wrapper. See GHSA-ch82-q8wq-2gfv.
  buildPowerShellCommand = (paths, script) => {
    const decoders = paths
      .map((path, i) =>
        `$p${i}=[System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(String(path), 'utf8').toString('base64')}'))`
      )
      .join(';')
    return `powershell.exe -NoLogo -NonInteractive -NoProfile -Command "${decoders};${script}"`
  }

  normalizeWindowsExecPath = (value) => {
    return String(value).replace(/^\/([a-zA-Z]:)/, '$1')
  }

  execBuffered (cmd) {
    return new Promise((resolve, reject) => {
      if (!this.enableSsh) {
        return reject(new Error(`do not support ${cmd.split(' ')[0]} operation in sftp mode`))
      }
      const { client } = this
      client.exec(cmd, this.getExecOpts(), (err, stream) => {
        if (err) {
          return reject(err)
        }
        let stdout = Buffer.from('')
        let stderr = Buffer.from('')
        let settled = false
        const settle = (result) => {
          if (settled) {
            return
          }
          settled = true
          resolve(result)
        }
        stream.on('close', (code) => {
          settle({
            code,
            stdout: stdout.toString(),
            stderr: stderr.toString()
          })
        }).on('end', () => {
          settle({
            code: 0,
            stdout: stdout.toString(),
            stderr: stderr.toString()
          })
        }).on('data', (data) => {
          stdout = Buffer.concat([stdout, data])
        })
        stream.stderr.on('data', (data) => {
          stderr = Buffer.concat([stderr, data])
        })
      })
    })
  }

  async getRemoteExecPlatform () {
    if (this.remoteExecPlatform) {
      return this.remoteExecPlatform
    }
    if (!this.remoteExecPlatformPromise) {
      this.remoteExecPlatformPromise = this.execBuffered('cmd.exe /d /s /c ver')
        .then(({ code, stdout, stderr }) => {
          const output = `${stdout}\n${stderr}`.toLowerCase()
          return code === 0 && output.includes('windows')
            ? 'windows'
            : 'posix'
        })
        .catch(() => 'posix')
        .then((platform) => {
          this.remoteExecPlatform = platform
          return platform
        })
    }
    return this.remoteExecPlatformPromise
  }

  async buildRemoteCommand (type, ...paths) {
    const platform = await this.getRemoteExecPlatform()
    if (platform === 'windows') {
      const winPaths = paths.map(this.normalizeWindowsExecPath)
      if (type === 'rmrf') {
        return this.buildPowerShellCommand([winPaths[0]], 'Remove-Item -LiteralPath $p0 -Force -Recurse')
      }
      if (type === 'cp') {
        return this.buildPowerShellCommand(winPaths, 'Copy-Item -LiteralPath $p0 -Destination $p1 -Recurse -Force')
      }
      if (type === 'mv') {
        return this.buildPowerShellCommand(winPaths, 'Move-Item -LiteralPath $p0 -Destination $p1 -Force')
      }
      if (type === 'folder-size') {
        return this.buildPowerShellCommand([winPaths[0]], 'Get-ChildItem -LiteralPath $p0 -Recurse -File | Measure-Object -Property Length -Sum')
      }
    }
    const posixArgs = paths.map(this.escapePosixPath)
    if (type === 'rmrf') {
      return `rm -rf ${posixArgs[0]}`
    }
    if (type === 'cp') {
      return `cp -r ${posixArgs[0]} ${posixArgs[1]}`
    }
    if (type === 'mv') {
      return `mv ${posixArgs[0]} ${posixArgs[1]}`
    }
    if (type === 'folder-size') {
      return `du -sh ${posixArgs[0]} && find ${posixArgs[0]} -type f | wc -l`
    }
    throw new Error(`unsupported remote command type: ${type}`)
  }

  /**
   * getHomeDir
   *
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * only support linux / mac
   * @return {Promise}
   */
  getHomeDir () {
    // return this.runCmd('eval echo "~$different_user"')
    // ext_home_dir
    return this.realpath('')
  }

  // getSftpHomeDir () {
  //   // return this.runCmd('eval echo "~$different_user"')
  //   // ext_home_dir
  //   return new Promise((resolve, reject) => {
  //     this.sftp.ext_home_dir('', (err, path) => {
  //       if (err) {
  //         return reject(err)
  //       }
  //       resolve(path)
  //     })
  //   })
  // }

  async rmdir (remotePath) {
    // A trailing slash makes LSTAT resolve a final link as a directory.
    // Keep intermediate components intact, including links followed by "..".
    const target = remotePath.replace(/\/+$/, '')
    if (!target || /^\/?[a-z]:$/i.test(target) || /(?:^|\/)\.{1,2}$/.test(target)) {
      throw new Error(`Invalid directory path: ${remotePath}`)
    }
    try {
      return await this.rmrf(target)
    } catch (err) {
      console.error('rm -rf dir error', err)
      return this.removeDirectoryRecursively(target)
    }
  }

  rmrf (remotePath) {
    return this.buildRemoteCommand('rmrf', remotePath)
      .then(cmd => this.runExec(cmd))
    // return new Promise((resolve, reject) => {
    //   const { client } = this
    //   const cmd = `rm -rf "${remotePath}"`
    //   this.runExec(cmd, this.getExecOpts(), (err, stream) => {
    //     if (err) {
    //       return reject(err)
    //     } else {
    //       console.log('rm -rf done', stream)
    //       resolve(1)
    //     }
    //   })
    // })
  }

  async removeDirectoryRecursively (remotePath, entry) {
    // A READDIR longname can be just a filename starting with "d".
    // Require explicit type bits before listing the requested directory.
    let type = entry?.mode & modeDirectoryMask
    if (!type) type = (await this.lstat(remotePath)).mode & modeDirectoryMask
    if (!type && !entry) {
      // Some servers supply the type only in the parent listing. Retain
      // the separator so a Windows drive root stays "C:/".
      const start = remotePath.lastIndexOf('/') + 1
      const parent = remotePath.slice(0, start) || '.'
      const name = remotePath.slice(start)
      const source = (await this.list(parent)).find(item => item.name === name)
      type = source?.mode & modeDirectoryMask
    }
    if (type === modeSymbolicValue) return this.rm(remotePath)
    if (type !== modeDirectoryValue) throw new Error(`Cannot confirm directory: ${remotePath}`)
    const contents = await this.list(remotePath)
    for (const item of contents) {
      const itemPath = `${remotePath}/${item.name}`
      if (item.type === 'd') {
        // Recursively delete subdirectories
        await this.removeDirectoryRecursively(itemPath, item)
      } else {
        // Delete files
        await this.rm(itemPath)
      }
    }
    // Finally, remove the directory itself
    await this.rmFolder(remotePath)
  }

  /**
   * create an empty file, fails when the name is already taken
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  async touch (remotePath) {
    if (!this.isSshFsFallback) return this.touchFile(remotePath)
    // Plain touch updates existing files. Check links too, and use sh's
    // noclobber option to protect a file created after the check.
    const script = 'if [ -e "$1" ] || [ -L "$1" ]; then echo exists; else : > "$1" && echo created; fi'
    const result = await this.sftp.runCmd(`sh -C -c '${script}' sh ${this.escapePosixPath(remotePath)}`)
    if (result.trim() === 'exists') throw new Error(`File already exists: ${remotePath}`)
    if (result.trim() !== 'created') throw new Error(`Could not create file: ${remotePath}`)
    return true
  }

  openFile = (remotePath) => {
    return new Promise((resolve, reject) => {
      this.sftp.open(remotePath, 'wx', (err, fd) => {
        if (err) {
          // SFTP v3 has no status for a taken name, OpenSSH sends FAILURE (4).
          if (err.code !== 4 && err.code !== 11) return reject(err)
          return this.lstat(remotePath).then(
            () => reject(new Error(`File already exists: ${remotePath}`)),
            () => reject(err)
          )
        }
        resolve(fd)
      })
    })
  }

  closeFile = (fd) => {
    return new Promise((resolve, reject) => {
      this.sftp.close(fd, err => {
        if (err) {
          return reject(err)
        }
        resolve(true)
      })
    })
  }

  touchFile = (remotePath) => {
    return this.withFileHandle(() => this.openFile(remotePath).then(this.closeFile))
  }

  /**
   * cp
   *
   * @param {String} from
   * @param {String} to
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  cp (from, to) {
    return this.buildRemoteCommand('cp', from, to)
      .then(cmd => this.runExec(cmd))
      .then(() => 1)
  }

  /**
   * mv
   *
   * @param {String} from
   * @param {String} to
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  mv (from, to) {
    return this.buildRemoteCommand('mv', from, to)
      .then(cmd => this.runExec(cmd))
      .then(() => 1)
  }

  runExec (cmd) {
    return this.execBuffered(cmd)
      .then(({ code, stdout, stderr }) => {
        if (stderr) {
          throw new Error(stderr.trim())
        }
        if (typeof code === 'number' && code !== 0) {
          throw new Error(stdout.trim() || `Command exited with code ${code}`)
        }
        return stdout
      })
  }

  async getFolderSize (folderPath) {
    const platform = await this.getRemoteExecPlatform()
    const cmd = await this.buildRemoteCommand('folder-size', folderPath)
    const output = await this.runExec(cmd)
    return platform === 'windows'
      ? getSizeCountWin(output)
      : getSizeCount(output)
  }

  // Browser handles stay reserved between pages, including while the
  // renderer decides whether to accept a replacement listing.
  handleQueue = []
  handlesInUse = 0
  verifiedHandles = 1
  transferHandles = 0

  // A paused transfer may hold the last spare slot indefinitely. An idle
  // browser cursor can be replayed if the user stays in this directory.
  releaseIdleDirectory () {
    const active = this.directory
    if (!this.handleQueue.length || !this.transferHandles || !active || active.reading ||
        this.checkingHandle || this.pendingDirectory?.handle) return
    this.releasedDirectory = { path: active.path, cursor: active.cursor }
    this.closeDirectory(active)
  }

  get handleLimit () {
    return Number(this.sftp.maxOpenHandles) || this.verifiedHandles
  }

  reserveHandle () {
    if (this.closed) throw new Error('SFTP session closed')
    if (this.handlesInUse >= this.handleLimit) {
      const wait = new Promise((resolve, reject) => this.handleQueue.push({ resolve, reject }))
      this.checkSpareHandle()
      this.releaseIdleDirectory()
      return wait
    }
    this.handlesInUse++
  }

  releaseHandle = () => {
    this.handlesInUse--
    if (this.handleQueue.length && this.handlesInUse < this.handleLimit) {
      this.handlesInUse++
      this.handleQueue.shift().resolve()
    }
  }

  async withFileHandle (operation) {
    const wait = this.reserveHandle()
    if (wait) await wait
    try {
      if (this.closed) throw new Error('SFTP session closed')
      return await operation()
    } finally {
      this.releaseHandle()
    }
  }

  // Transfers normally use their own channel. When a second channel is
  // refused, coordinate each OPEN/OPENDIR with this pane until CLOSE.
  transferChannel (cancelled) {
    // Folder downloads share a single set of disconnect listeners.
    if (!cancelled && this.folderChannel) return this.folderChannel
    const { sftp } = this
    const handles = new Set()
    const open = method => (...args) => {
      const callback = args.pop()
      const acquire = async () => {
        const wait = this.reserveHandle()
        if (wait) await wait
        try {
          if (this.closed || cancelled?.()) throw new Error('Transfer cancelled')
          const handle = await promisify(sftp[method].bind(sftp))(...args)
          handles.add(handle)
          this.transferHandles++
          this.releaseIdleDirectory()
          return handle
        } catch (error) {
          this.releaseHandle()
          throw error
        }
      }
      acquire().then(handle => callback(null, handle), callback)
    }
    const close = (handle, callback) => {
      if (!handles.delete(handle)) return callback()
      this.transferHandles--
      sftp.close(handle, error => {
        this.releaseHandle()
        callback(error)
      })
    }
    const methods = { open: open('open'), opendir: open('opendir'), close }
    const channel = new Proxy(sftp, {
      get (target, key) {
        if (Object.hasOwn(methods, key)) return methods[key]
        const value = target[key]
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
    if (!cancelled) this.folderChannel = channel
    return channel
  }

  /**
   * list remote directory
   *
   * @param {String} remotePath
   * @return {Promise} list
   */
  list (remotePath) {
    return this.withFileHandle(async () => {
      const { sftp } = this
      return fileItems(await promisify(sftp.readdir.bind(sftp))(remotePath))
    })
  }

  closeDirectory (directory) {
    if (!directory || directory.closed) return
    if (this.pendingDirectory === directory) this.pendingDirectory = null
    if (!directory.handle) return
    directory.closed = true
    if (this.directory === directory) this.directory = null
    directory.sftp.close(directory.handle, this.releaseHandle)
  }

  // Only retire the visible directory after the renderer accepts the new
  // one. A successful response can be superseded while still in transit.
  async acceptDirectory (cursor) {
    const next = this.pendingDirectory
    if ((next?.cursor ?? null) !== cursor || next?.reading) return false
    this.closeDirectory(this.directory)
    this.directory = next
    this.releasedDirectory = null
    this.pendingDirectory = null
    this.releaseIdleDirectory()
    return true
  }

  // A local navigation can supersede a paired read without sending
  // another OPENDIR. Release only that unaccepted page's handle.
  async discardDirectory (cursor) {
    const next = this.pendingDirectory
    if (!cursor || next?.cursor !== cursor || next.reading) return false
    this.closeDirectory(next)
    return true
  }

  // SFTP v3 servers may omit limits@openssh.com. Test one extra slot
  // before retaining a cursor, then only when an operation would block.
  // A paused transfer can otherwise starve navigation indefinitely.
  checkSpareHandle () {
    const { sftp } = this
    if (this.closed || sftp.maxOpenHandles != null || this.reachedLimit) return
    if (this.checkingHandle) return this.checkingHandle
    // A directory may have been renamed or become inaccessible. A
    // failed path lookup tells us nothing about the handle limit.
    const paths = new Set([this.directory?.path, this.pendingDirectory?.path, this.lastDirectoryPath, '.'])
    const open = promisify(sftp.opendir.bind(sftp))
    this.handlesInUse++
    const finish = (opened) => {
      this.checkingHandle = null
      this.releaseHandle()
      if (opened && this.handleQueue.length) this.checkSpareHandle()
      this.releaseIdleDirectory()
    }
    const check = async () => {
      let failed = false
      for (const path of paths) {
        if (!path || this.closed) continue
        let handle
        try {
          handle = await open(path)
        } catch (error) {
          if (error.code === 4) failed = true
          if ([2, 3, 4].includes(error.code)) continue
          break
        }
        this.verifiedHandles = Math.max(this.verifiedHandles, this.handlesInUse)
        sftp.close(handle, () => finish(true))
        return
      }
      this.reachedLimit = failed
      finish(false)
    }
    this.checkingHandle = check()
    return this.checkingHandle
  }

  // One active browser per SFTP session. Keep the old handle usable if
  // navigation fails, and never expose a raw SFTP handle to the renderer.
  async listPage (path, cursor, bulk = false) {
    const { sftp } = this
    // A same-path refresh may need several pages to cover the viewport
    // before the renderer accepts the replacement.
    const pending = !cursor || this.pendingDirectory?.cursor === cursor
    let directory = pending ? this.pendingDirectory : this.directory
    if (cursor) {
      if (this.releasedDirectory?.cursor === cursor && this.releasedDirectory.path === path) {
        return { restart: true }
      }
      if (!directory || directory.cursor !== cursor || directory.path !== path || directory.reading) {
        throw new Error('Directory listing expired. Refresh the directory.')
      }
    } else {
      this.closeDirectory(this.pendingDirectory)
      directory = { sftp, path, cursor: generate() }
      this.pendingDirectory = directory
    }
    directory.reading = true
    const read = promisify(sftp.readdir.bind(sftp))
    const readBatch = () => read(directory.handle).catch(error => {
      // ssh2 filters dot entries. Only SSH_FX_EOF ends the listing.
      if (error.code !== 1) throw error
      return null
    })
    const entries = []
    // READDIR batch sizes are server-defined. Stop after enough rows for
    // the first screen, then amortize IPC on scroll or a full-directory action.
    const target = bulk ? 4096 : cursor ? 256 : 160
    let done = false
    const batchLimit = bulk ? Infinity : 4
    let batches = 0
    try {
      if (!cursor) {
        const wait = this.reserveHandle()
        if (wait) await wait
        try {
          if (this.closed || this.pendingDirectory !== directory) throw new Error('Directory listing cancelled')
          directory.handle = await promisify(sftp.opendir.bind(sftp))(path)
        } catch (error) {
          this.releaseHandle()
          throw error
        }
      }
      // Some servers send only a few entries per response. Bound round
      // trips too, so a slow link can paint a shorter page and fill it in.
      let full = false
      // OpenSSH returns at most 100 entries per READDIR. The first page
      // needs a second batch or EOF, so send both requests in one round
      // trip. Keep other servers and subsequent pages sequential.
      let pipeline = !cursor && !bulk && sftp._isOpenSSH
      while (true) {
        if (this.closed || directory.closed || (!cursor && this.pendingDirectory !== directory)) {
          throw new Error('Directory listing cancelled')
        }
        if (!full && (entries.length >= target || batches >= batchLimit)) {
          if (this.handleLimit === 1) await this.checkSpareHandle()
          if (this.handleLimit > 1) break
          full = true
          continue
        }
        const responses = pipeline
          ? await Promise.all([readBatch(), readBatch()])
          : [await readBatch()]
        pipeline = false
        for (const batch of responses) {
          if (batch === null) {
            done = true
            break
          }
          if (batch.length) batches++
          for (const entry of batch) entries.push(entry)
        }
        if (done) break
      }
      if (this.closed || (pending ? this.pendingDirectory : this.directory) !== directory) {
        throw new Error('Directory listing cancelled')
      }
      this.lastDirectoryPath = path
      if (done) this.closeDirectory(directory)
      return { items: fileItems(entries), cursor: done ? null : directory.cursor }
    } catch (error) {
      this.closeDirectory(directory)
      throw error
    } finally {
      directory.reading = false
      this.releaseIdleDirectory()
    }
  }

  /**
   * mkdir
   *
   * @param {String} remotePath
   * @param {Object} attributes
   * An object with the following valid properties:

      mode - integer - Mode/permissions for the resource.
      uid - integer - User ID of the resource.
      gid - integer - Group ID of the resource.
      size - integer - Resource size in bytes.
      atime - integer - UNIX timestamp of the access time of the resource.
      mtime - integer - UNIX timestamp of the modified time of the resource.

      When supplying an ATTRS object to one of the SFTP methods:
      atime and mtime can be either a Date instance or a UNIX timestamp.
      mode can either be an integer or a string containing an octal number.
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  mkdir (remotePath, options = {}) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.mkdir(remotePath, options, err => {
        if (err) reject(err)
        else resolve(1)
      })
    })
  }

  /**
   * stat
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise} stat
   *  stats.isDirectory()
      stats.isFile()
      stats.isBlockDevice()
      stats.isCharacterDevice()
      stats.isSymbolicLink()
      stats.isFIFO()
      stats.isSocket()
   */
  stat (remotePath) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.stat(remotePath, (err, stat) => {
        if (err) reject(err)
        else {
          resolve(
            Object.assign(stat, {
              isDirectory: stat.isDirectory()
            })
          )
        }
      })
    })
  }

  /**
   * readlink
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise} target
   */
  readlink (remotePath) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.readlink(remotePath, (err, target) => {
        if (err) reject(err)
        else resolve(target)
      })
    })
  }

  /**
   * realpath
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise} target
   */
  realpath (remotePath) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.realpath(remotePath, (err, target) => {
        if (err) reject(err)
        else resolve(target)
      })
    })
  }

  /**
   * lstat
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise} stat
   *  stats.isDirectory()
      stats.isFile()
      stats.isBlockDevice()
      stats.isCharacterDevice()
      stats.isSymbolicLink()
      stats.isFIFO()
      stats.isSocket()
   */
  lstat (remotePath) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.lstat(remotePath, (err, stat) => {
        if (err) reject(err)
        else resolve(stat)
      })
    })
  }

  /**
   * chmod
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  chmod (remotePath, mode) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.chmod(remotePath, mode, (err) => {
        if (err) reject(err)
        else resolve(1)
      })
    })
  }

  /**
   * rename
   *
   * @param {String} remotePath
   * @param {String} remotePathNew
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  rename (remotePath, remotePathNew) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.rename(remotePath, remotePathNew, (err) => {
        if (err) reject(err)
        else resolve(1)
      })
    })
  }

  /**
   * rm delete single file
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  rmFolder (remotePath) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.rmdir(remotePath, (err) => {
        if (err) reject(err)
        else resolve(1)
      })
    })
  }

  /**
   * rm delete single file
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  rm (remotePath) {
    return new Promise((resolve, reject) => {
      const { sftp } = this
      sftp.unlink(remotePath, (err) => {
        if (err) reject(err)
        else resolve(1)
      })
    })
  }

  /**
   * readFile single file
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  readFile (remotePath) {
    return this.withFileHandle(() => readRemoteFile(this.sftp, remotePath))
  }

  /**
   * download a remote file as-is to a temp file and open it with the system
   * default application (binary-safe, unlike readFile)
   *
   * @param {String} remotePath
   * @param {String} name
   * @return {Promise}
   */
  async openWithDefaultApp (remotePath, name) {
    if (this.isSshFsFallback) throw new Error('Opening a remote file requires SFTP')
    return this.openCopies.open(name, output => {
      return this.withFileHandle(() => streamPipeline(
        this.sftp.createReadStream(remotePath, { highWaterMark: 1024 * 1024 }), output
      ))
    })
  }

  async uploadClipboardImage (base64) {
    // The file pane's IPC connection can outlive its SFTP subsystem. Only
    // return null before OPEN, so the caller can safely try a new channel.
    const { sftp } = this
    if (!sftp || this.isSshFsFallback || sftp.readable === false ||
        (sftp.outgoing && sftp.outgoing.state !== 'open')) return null
    const png = Buffer.from(base64, 'base64')
    if (png.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new Error('Invalid clipboard PNG')
    const path = `/tmp/electerm-${randomUUID()}.png`
    return this.withFileHandle(async () => {
      // Only remove a partial upload if we created the file ourselves.
      const handle = await promisify(sftp.open).call(sftp, path, 'wx', 0o600)
      try {
        try {
          // The packet limit includes the request header and file handle.
          const limit = sftp.getMaxWriteLength?.(handle) ?? 32 * 1024
          if (limit === 0) throw new Error('SFTP packet limit leaves no room for file data')
          const write = promisify(sftp.write.bind(sftp))
          for (let offset = 0; offset < png.length; offset += limit) {
            await write(handle, png, offset, Math.min(limit, png.length - offset), offset)
          }
        } finally {
          await promisify(sftp.close).call(sftp, handle)
        }
      } catch (err) {
        await promisify(sftp.unlink).call(sftp, path).catch(() => {})
        throw err
      }
      return path
    })
  }

  /**
   * writeFile single file
   *
   * @param {String} remotePath
   * https://github.com/mscdex/ssh2/blob/master/SFTP.md
   * @return {Promise}
   */
  writeFile (remotePath, str, mode) {
    return this.withFileHandle(() => writeRemoteFile(this.sftp, remotePath, str, mode))
  }
  // end
}

exports.Sftp = commonExtends(Sftp)
