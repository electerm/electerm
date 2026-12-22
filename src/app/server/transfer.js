/**
 * transfer class
 */

const fs = require('original-fs')
const tar = require('../lib/tar-stream')
const { elevatedDownload, permissionDenied, supportsSudoFile } = require('./elevated-read')
const _ = require('../lib/lodash.js')
const log = require('../common/log')
const { createSessionChannels } = require('./session-ssh/session-channels')
const { SftpFolderDownload } = require('./sftp-folder-download')

const { FolderTransfer } = require('ssh2-scp/folder-transfer')

const defaultChunkSize = 32 * 1024
const defaultConcurrency = 64
const largeUploadChunkSize = 128 * 1024
const transferWindow = defaultChunkSize * defaultConcurrency

class Transfer {
  constructor ({
    remotePath,
    localPath,
    editorText,
    options = {},
    id,
    type = 'download',
    sftp,
    fileSession,
    conn,
    sftpId,
    isDirectory = false,
    ws,
    encode = 'utf8'
  }) {
    this.id = id
    const isd = type === 'download'
    this.src = isd ? sftp : fs
    this.dst = isd ? fs : sftp
    this.sftp = sftp
    this.ownsSftp = false
    this.sftpId = sftpId
    this.srcPath = isd ? remotePath : localPath
    this.dstPath = !isd ? remotePath : localPath
    this.conn = conn
    this.pausing = false
    this.hadError = false
    this.isUpload = isd
    this.isDirectory = isDirectory
    if (type === 'upload' && !isDirectory && typeof editorText === 'string') {
      this.editorText = editorText
    }
    this.options = options
    this.allowPrompt = (type === 'upload' || type === 'download') && !isDirectory && options.promptForSudo === true && supportsSudoFile(conn, remotePath, encode)
    this.concurrency = options.concurrency || defaultConcurrency
    this.chunkSize = options.chunkSize || defaultChunkSize
    this.mode = options.mode
    this.encode = encode
    this.onData = _.throttle((data) => {
      if (this.onDestroy || this.folderFinished) return
      ws.s({
        id: 'transfer:data:' + id,
        data
      })
    }, type === 'upload' ? 300 : 3000)
    this.timers = {}

    this.ws = ws
    this.initTransfer(type, fileSession).catch(err => this.onError(err))
  }

  shouldUseSsh2ScpTransfer = () => {
    if ((this.src && this.src.isSshFsFallback) || (this.dst && this.dst.isSshFsFallback)) {
      return true
    }
    return false
  }

  initTransfer = async (type, fileSession) => {
    // For regular file transfers (not folder transfers, not SSH FS fallback),
    // create a separate SFTP channel on the same SSH connection so that
    // directory listing and other SFTP operations remain responsive.
    // Each transfer gets its own dedicated channel and closes it when done.
    if (
      !this.isDirectory &&
      this.conn &&
      !this.shouldUseSsh2ScpTransfer()
    ) {
      try {
        const separateSftp = await new Promise((resolve, reject) => {
          this.conn.sftp((err, sftp) => {
            if (err) {
              return reject(err)
            }
            resolve(sftp)
          })
        })
        if (this.onDestroy) {
          separateSftp.end()
          return
        }
        this.sftp = separateSftp
        this.ownsSftp = true
        const isd = type === 'download'
        this.src = isd ? separateSftp : fs
        this.dst = isd ? fs : separateSftp
      } catch (e) {
        if (this.onDestroy) return
        // Fallback to the shared SFTP channel (src/dst already set in constructor)
      }
    }

    // Editor saves have no local file. Keep the snapshot in memory and use
    // the same permission handshake as an ordinary upload.
    if (this.editorText !== undefined) {
      this.fsize = Buffer.byteLength(this.editorText)
      try {
        if (!this.ownsSftp && fileSession) {
          await fileSession.writeFile(this.dstPath, this.editorText, this.mode)
        } else {
          await require('./sftp-file').writeRemoteFile(this.sftp, this.dstPath, this.editorText, this.mode)
        }
      } catch (err) {
        if (!this.onDestroy) this.onDstOpen(err)
        return
      }
      if (!this.onDestroy) this.onEnd()
      return
    }
    if (!this.ownsSftp && fileSession) {
      this.sftp = fileSession.transferChannel(this.isDirectory ? undefined : () => this.onDestroy)
      if (type === 'download') this.src = this.sftp
      else this.dst = this.sftp
    }
    if (this.isDirectory && this.conn) {
      return this.transferFolder(type)
    }
    if (this.shouldUseSsh2ScpTransfer()) {
      return this.ssh2ScpTransfer(type)
    }
    this.fastXfer(type)
  }

  transferFolder = async (type) => {
    const remotePath = type === 'download' ? this.srcPath : this.dstPath
    const localPath = type === 'download' ? this.dstPath : this.srcPath
    const onProgress = (transferred, total) => this.onData({ transferred, total })
    const channels = createSessionChannels(this.conn)
    this.folderChannels = channels
    let retryError
    // A refused platform probe can be followed by a channel-open error from
    // the second probe. Record the negotiation result at the ssh2 callback.
    const session = {
      exec: (command, callback) => {
        // ssh2-scp has no option to dereference links when creating a download archive.
        const remoteCommand = command.replace(
          /^(tar |powershell -NoProfile -Command "& \{ tar )-cf - -C /,
          '$1-chf - -C '
        )
        return channels.client.exec(remoteCommand, (err, channel) => {
          // ssh2 puts the numeric SSH_MSG_CHANNEL_OPEN_FAILURE reason on an
          // error from the peer. A transport error has no such reason.
          const channelOpenRejected = Number.isInteger(err?.reason) && err.message.startsWith('(SSH) Channel open failure:')
          retryError = err?.message === 'Unable to exec' || (retryError && channelOpenRejected) ? err : undefined
          callback(err, channel)
        })
      }
    }
    const folderOpts = { type, remotePath, localPath, chunkSize: this.chunkSize, onProgress }
    const warnings = []
    let retryOverSftp = false
    try {
      try {
        if (this.encode !== 'utf8') {
          folderOpts.iconv = require('iconv-lite')
          folderOpts.encoding = this.encode
        }
        this.activeTransfer = new FolderTransfer(session, tar, folderOpts)
        await this.activeTransfer.startTransfer()
      } catch (err) {
        if (this.onDestroy) return
        if (err !== retryError || type !== 'download' || this.sftp?.isSshFsFallback ||
            !this.sftp?.readable || this.sftp.outgoing?.state !== 'open') throw err
        retryOverSftp = true
      } finally {
        channels.close()
        this.folderChannels = null
      }

      if (retryOverSftp && !this.onDestroy) {
        this.activeTransfer = new SftpFolderDownload(this.sftp, {
          ...folderOpts,
          onWarning: warning => warnings.push(warning)
        })
        if (this.pausing) this.activeTransfer.pause()
        await this.activeTransfer.startTransfer()
      }
      if (!this.onDestroy) {
        const { transferred, total } = this.activeTransfer.getState()
        this.onEnd({ transferred, size: total, ...(warnings.length && { warnings }) })
      }
    } finally {
      this.folderFinished = true
    }
  }

  ssh2ScpTransfer = async (type) => {
    try {
      const sshFs = type === 'download' ? this.src : this.dst
      const remotePath = type === 'download' ? this.srcPath : this.dstPath
      const localPath = type === 'download' ? this.dstPath : this.srcPath
      const { Transfer: Ssh2ScpTransfer } = require('ssh2-scp/transfer')
      this.activeTransfer = new Ssh2ScpTransfer(sshFs, {
        type,
        remotePath,
        localPath,
        chunkSize: this.chunkSize,
        onProgress: (transferred) => {
          this.onData(transferred)
        }
      })
      await this.activeTransfer.startTransfer()
      this.onEnd()
    } catch (err) {
      this.onError(err)
    }
  }

  tryCreateBuffer = (size) => {
    try {
      return Buffer.allocUnsafe(size)
    } catch (ex) {
      return ex
    }
  }

  // from https://github.com/mscdex/ssh2-streams/blob/master/lib/sftp.js
  fastXfer () {
    this.openFile(this.src, this.srcPath, 'r', this.onSrcOpen)
  }

  openFile (endpoint, path, mode, callback) {
    endpoint.open(path, mode, (err, handle) => {
      if (this.onDestroy) {
        if (!err) endpoint.close(handle, log.error)
        return
      }
      callback(err, handle)
    })
  }

  onSrcOpen = (err, sourceHandle) => {
    if (this.src !== fs && this.allowPrompt && permissionDenied(err)) {
      return this.requestSudo(err, password => elevatedDownload(this, password))
    }
    if (err) {
      return this.onError(err)
    }
    const { src } = this
    const th = this

    th.srcHandle = sourceHandle

    src.fstat(th.srcHandle, this.tryStat)
  }

  tryStat = (err, attrs) => {
    if (this.onDestroy) return
    const { src, dst, srcPath, dstPath } = this
    const th = this
    if (err) {
      if (src !== fs) {
        // Try stat() for sftp servers that may not support fstat() for
        // whatever reason
        src.stat(srcPath, (err_, attrs_) => {
          if (err_) {
            return th.onError(err_)
          }
          this.tryStat(null, attrs_)
        })
        return
      }
      return th.onError(err)
    }
    this.allowPrompt = this.allowPrompt && attrs.isFile()
    this.fsize = attrs.size
    this.openFile(dst, dstPath, 'w', this.onDstOpen)
  }

  requestSudo = (err, run) => {
    this.allowPrompt = false
    this.disposePrompt = this.ws.once(({ approved, password }) => {
      if (this.onDestroy) return
      if (approved !== true || typeof password !== 'string' || /[\r\n\0]/.test(password)) {
        return this.onError(err)
      }
      Promise.resolve().then(() => {
        if (!this.onDestroy) return run(password)
      }).catch(error => this.onError(error))
    }, 'sudo:' + this.id)
    this.ws.s({ id: 'transfer:permission:' + this.id })
  }

  onDstOpen = (err, destHandle) => {
    if (this.dst !== fs && this.allowPrompt && permissionDenied(err)) {
      return this.requestSudo(err, password => require('./elevated-upload').elevatedUpload(this, password))
    }
    if (err) {
      return this.onError(err)
    }

    let {
      concurrency,
      chunkSize,
      mode
    } = this
    const onstep = this.onData
    const { src, dst, dstPath } = this
    const th = this

    // internal state variables
    let pdst = 0
    let total = 0

    const { fsize } = this

    th.dstHandle = destHandle

    let hadError = false

    function onerror (err) {
      if (hadError) return
      hadError = true
      const canCloseSrc = th.srcHandle && (src === fs || (src.outgoing && src.outgoing.state === 'open'))
      const canCloseDst = th.dstHandle && (dst === fs || (dst.outgoing && dst.outgoing.state === 'open'))

      const closeHandles = () => {
        let left = 0
        if (canCloseSrc) ++left
        if (canCloseDst) ++left
        const finish = () => {
          if (--left === 0) {
            if (err) th.onError(err)
            else th.onEnd()
          }
        }
        if (left === 0) {
          if (err) th.onError(err)
          else th.onEnd()
          return
        }
        if (canCloseSrc) {
          src.close(th.srcHandle, () => {
            th.srcHandle = undefined
            finish()
          })
        }
        if (canCloseDst) {
          dst.close(th.dstHandle, () => {
            th.dstHandle = undefined
            finish()
          })
        }
      }

      // Do not preserve source file mtime on destination after transfer.
      // The uploaded/downloaded file should have the transfer time as both
      // create time and modify time, which is the common practice for
      // SFTP/FTP clients (e.g. OpenSSH sftp, FileZilla).
      closeHandles()
    }

    if (fsize <= 0) {
      return onerror()
    }

    if (src === fs && !this.options.chunkSize && !this.options.concurrency) {
      const maxWriteLength = dst.getMaxWriteLength?.(destHandle)
      if (maxWriteLength === 0) {
        return onerror(new Error('SFTP packet limit leaves no room for file data'))
      }
      if (maxWriteLength >= largeUploadChunkSize && fsize >= transferWindow) {
        // Keep the same 2 MiB in flight with fewer WRITE requests.
        chunkSize = largeUploadChunkSize
        concurrency = transferWindow / chunkSize
      } else if (maxWriteLength < chunkSize) {
        chunkSize = maxWriteLength
      }
    }

    let bufsize = chunkSize * concurrency
    // Use less memory where possible
    while (bufsize > fsize) {
      if (concurrency === 1) {
        bufsize = fsize
        break
      }
      bufsize -= chunkSize
      --concurrency
    }

    const readbuf = th.tryCreateBuffer(bufsize)
    if (readbuf instanceof Error) {
      return th.onError(readbuf)
    }

    if (mode !== undefined) {
      dst.fchmod(th.dstHandle, mode, function tryAgain (err) {
        if (err) {
          // Try chmod() for sftp servers that may not support fchmod() for
          // whatever reason
          dst.chmod(dstPath, mode, function (err_) {
            tryAgain()
          })
          return
        }
        startReads()
      })
    } else {
      startReads()
    }

    function onread (err, nb, data, dstpos, datapos, origChunkLen) {
      if (hadError) {
        return
      }
      if (err) {
        return onerror(err)
      }

      if (th.onDestroy) {
        return
      }

      datapos = datapos || 0

      dst.write(th.dstHandle, readbuf, datapos, nb, dstpos, writeCb)

      function writeCb (err) {
        if (hadError) {
          return
        }
        if (err) {
          return onerror(err)
        }

        total += nb
        onstep && onstep(total, nb, fsize)

        if (nb < origChunkLen) {
          return singleRead(datapos, dstpos + nb, origChunkLen - nb)
        }

        if (total === fsize) {
          return onerror()
        }

        if (pdst >= fsize) {
          return
        }

        const chunk = (pdst + chunkSize > fsize ? fsize - pdst : chunkSize)
        singleRead(datapos, pdst, chunk)
        pdst += chunk
      }
    }

    function makeCb (psrc, pdst, chunk) {
      return function (err, nb, data) {
        onread(err, nb, data, pdst, psrc, chunk)
      }
    }

    function singleRead (psrc, pdst, chunk) {
      if (th.onDestroy || hadError) {
        return
      }
      if (th.pausing) {
        th.timers[psrc + ':' + pdst] = setTimeout(() => {
          singleRead(psrc, pdst, chunk)
        }, 2)
        return
      }
      src.read(
        th.srcHandle,
        readbuf,
        psrc,
        chunk,
        pdst,
        makeCb(psrc, pdst, chunk)
      )
    }

    function startReads () {
      let reads = 0
      let psrc = 0
      while (pdst < fsize && reads < concurrency) {
        const chunk = (pdst + chunkSize > fsize ? fsize - pdst : chunkSize)
        singleRead(psrc, pdst, chunk)
        psrc += chunk
        pdst += chunk
        ++reads
      }
    }
  }

  onEnd = (data = null, id = this.id, ws = this.ws) => {
    ws?.s({
      id: 'transfer:end:' + id,
      data
    })
  }

  onError = (err = '', id = this.id, ws = this.ws) => {
    if (!err) {
      return this.onEnd()
    }
    ws && ws.s({
      id: 'transfer:err:' + id,
      error: {
        message: err.message,
        stack: err.stack
      }
    })
  }

  pause = () => {
    this.pausing = true
    this.activeTransfer?.pause?.()
  }

  resume = () => {
    this.pausing = false
    this.activeTransfer?.resume?.()
  }

  kill = () => {
    if (this.src && this.srcHandle && this.src.close) {
      this.src.close(this.srcHandle, log.error)
    }
    if (this.dst && this.dstHandle && this.dst.close) {
      this.dst.close(this.dstHandle, log.error)
    }
    // Close the transfer-specific SFTP channel if we created one
    if (this.ownsSftp && this.sftp && this.sftp.end) {
      this.sftp.end()
    }
    this.src = null
    this.dst = null
    this.srcHandle = null
    this.dstHandle = null
  }

  destroy = () => {
    if (this.onDestroy) return
    this.onDestroy = true
    this.disposePrompt?.()
    this.folderChannels?.close()
    this.activeTransfer?.destroy?.()
    setTimeout(this.kill, 200)
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    if (this.timers) {
      Object.keys(this.timers).forEach(k => {
        clearTimeout(this.timers[k])
        this.timers[k] = null
      })
      this.timers = null
    }
  }

  // end
}

module.exports = { Transfer }
