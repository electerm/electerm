const loadWindowsIntermediates = require('../lib/windows-intermediates')
const { isIPv4, isIPv6 } = require('net')
const { posix } = require('path')
const tls = require('tls')
const proxySock = require('./socks')
const ftp = require('basic-ftp')
// basic-ftp exposes prepareTransfer, but keeps its strict PASV strategy and
// FTPS-aware data socket helper in the transfer module.
const transfer = require('basic-ftp/dist/transfer')
const iconv = require('iconv-lite')

// basic-ftp counts bytesRead + bytesWritten on each data socket. A plain FTP
// tunnel has already exchanged proxy messages before the transfer starts.
const tunnelOverhead = new WeakMap()

// A missing path, an unsupported command or a write-only folder can all
// prevent a lookup. Connection and transfer failures should still surface.
function ignoreUnavailableMetadata (error) {
  if (!(error instanceof ftp.FTPError) || ![500, 501, 502, 504, 550].includes(error.code)) throw error
}

function passiveStrategy (ignorePasvIp, disableEpsv) {
  return async context => {
    const host = context.socket.remoteAddress?.replace(/^::ffff:/i, '')
    if (!host) throw new Error('FTP control socket is disconnected')
    // PASV can only encode IPv4 addresses.
    if (!isIPv4(host)) return ftp.enterPassiveModeIPv6(context)
    if (!disableEpsv) {
      try {
        return await ftp.enterPassiveModeIPv6(context)
      } catch (err) {
        // An EPSV port can be unreachable even after earlier transfers worked.
        if (context.closed) throw err
      }
    }
    if (!ignorePasvIp) return transfer.enterPassiveModeIPv4_forceControlHostIP(context)
    const response = await context.request('PASV')
    const { port } = transfer.parsePasvResponse(response.message)
    await transfer.connectForPassiveTransfer(host, port, context)
    return response
  }
}

// The control socket's peer is the proxy. For each transfer, tunnel to the
// original FTP host and use only the port from the server's passive reply.
function proxiedTransfer (endpoint, secure) {
  return async context => {
    async function open (command) {
      const response = await context.request(command)
      const port = command === 'EPSV'
        ? transfer.parseEpsvResponse(response.message)
        : transfer.parsePasvResponse(response.message).port
      if (!(port > 0 && port <= 65535)) throw new Error('Invalid FTP data port')
      const { socket } = await proxySock({ ...endpoint, port })
      if (context.closed) {
        socket.destroy()
        throw new Error('FTP control socket is disconnected')
      }
      if (secure) {
        // As in basic-ftp, reuse the FTPS session and let the transfer start
        // before secureConnect. Some servers wait for the transfer command.
        const data = tls.connect({
          ...context.tlsOptions,
          socket,
          session: context.tlsSessionStore ?? context.socket.getSession()
        })
        data.on('session', session => { context.tlsSessionStore = session })
        context.dataSocket = data
      } else {
        tunnelOverhead.set(socket, socket.bytesRead + socket.bytesWritten - socket.readableLength)
        context.dataSocket = socket
        // socks resumes a newly connected socket in setImmediate. Pause it
        // again before sending the transfer command. basic-ftp only starts
        // reading after the 125/150 reply on the separate control channel.
        if (socket.isPaused()) {
          await new Promise(resolve => setImmediate(resolve))
          socket.pause()
        }
      }
      return response
    }
    try {
      return await open('EPSV')
    } catch (err) {
      if (context.closed || isIPv6(endpoint.host)) throw err
      return open('PASV')
    }
  }
}

class FtpClientWrapper {
  constructor ({ ignorePasvIp, disableEpsv, proxy } = {}) {
    this.client = new ftp.Client()
    // A tunnel's socket peer is the proxy, not the FTP server.
    if (!proxy && (ignorePasvIp === true || disableEpsv === true)) {
      this.client.prepareTransfer = passiveStrategy(ignorePasvIp === true, disableEpsv === true)
    }
    this.directTransfer = this.client.prepareTransfer
    this.queue = Promise.resolve()
    this.encoding = 'utf-8'
  }

  setEncoding (encoding) {
    this.encoding = encoding || 'utf-8'
    // When using non-UTF-8 encoding, set the FTP control connection to use latin1 (binary)
    // This prevents the library from incorrectly decoding the server's response
    if (this.encoding !== 'utf-8') {
      this.client.ftp.encoding = 'latin1'
    }
  }

  decodeString (str) {
    if (!str) {
      return str
    }
    if (this.encoding === 'utf-8') {
      return str
    }
    try {
      // Convert the latin1 string back to buffer, then decode with target encoding
      const buf = Buffer.from(str, 'latin1')
      return iconv.decode(buf, this.encoding)
    } catch (e) {
      return str
    }
  }

  encodeString (str) {
    if (!str) {
      return str
    }
    if (this.encoding === 'utf-8') {
      return str
    }
    try {
      // Encode with target encoding, then convert to latin1 string for FTP commands
      const buf = iconv.encode(str, this.encoding)
      return buf.toString('latin1')
    } catch (e) {
      return str
    }
  }

  // Distinct names can collapse to the same '?' substitution on legacy
  // servers. Reject that destination before sending MKD, STOR or APPE.
  encodeDestination (path) {
    if (this.encoding === 'utf-8') return path
    // Some encodings offered by the bookmark form have no iconv-lite
    // codec. Preserve the existing ASCII passthrough for those profiles.
    if (!iconv.encodingExists(this.encoding) && /^\p{ASCII}*$/u.test(path)) return path
    const bytes = iconv.encode(path, this.encoding)
    if (iconv.decode(bytes, this.encoding) !== path) {
      throw new Error(`Cannot represent FTP destination in ${this.encoding}: ${path}`)
    }
    return bytes.toString('latin1')
  }

  async enqueue (fn) {
    this.queue = this.queue.then(() => fn(), () => fn())
    return this.queue
  }

  set verbose (value) {
    this.client.ftp.verbose = value
  }

  get verbose () {
    return this.client.ftp.verbose
  }

  async access (options) {
    return this.enqueue(async () => {
      if (options.secure) {
        await loadWindowsIntermediates()
      }
      if (options.proxy) {
        return this._accessViaProxy(options)
      }
      this.client.prepareTransfer = this.directTransfer
      const { proxy, readyTimeout, ...ftpOptions } = options
      return this.client.access(ftpOptions)
    })
  }

  async _accessViaProxy (options) {
    const endpoint = {
      readyTimeout: options.readyTimeout || 10000,
      host: options.host,
      proxy: options.proxy
    }
    const { socket } = await proxySock({ ...endpoint, port: options.port || 21 })
    const ftpClient = this.client
    ftpClient.ftp.reset()
    ftpClient.ftp.socket = socket
    const secure = options.secure === true
    ftpClient.prepareTransfer = proxiedTransfer(endpoint, secure)
    // Wait for FTP welcome response (mirrors Client._handleConnectResponse)
    const welcome = await ftpClient.ftp.handle(undefined, (res, task) => {
      if (res instanceof Error) {
        task.reject(res)
      } else if (res.code >= 200 && res.code < 300) {
        task.resolve(res)
      } else {
        task.reject(new ftp.FTPError(res))
      }
    })
    if (secure) {
      const secureOptions = { ...(options.secureOptions || {}) }
      secureOptions.host = secureOptions.host || options.host
      await ftpClient.useTLS(secureOptions)
    }
    await ftpClient.sendIgnoringError('OPTS UTF8 ON')
    await ftpClient.login(options.user || 'anonymous', options.password || 'guest')
    // basic-ftp checks the outer socket's encrypted flag before sending
    // PBSZ and PROT. Only an FTP-level TLS upgrade enables those commands.
    if (!secure && socket.encrypted) {
      Object.defineProperty(ftpClient.ftp, 'hasTLS', { value: false, configurable: true })
      try {
        await ftpClient.useDefaultSettings()
      } finally {
        delete ftpClient.ftp.hasTLS
      }
    } else {
      await ftpClient.useDefaultSettings()
    }
    return welcome
  }

  async pwd () {
    const result = await this.enqueue(() => this.client.pwd())
    return this.decodeString(result)
  }

  async removeEmptyDir (path) {
    const encodedPath = this.encodeString(path)
    return this.enqueue(() => this.client.removeEmptyDir(encodedPath))
  }

  async remove (path) {
    const encodedPath = this.encodeString(path)
    return this.enqueue(() => this.client.remove(encodedPath))
  }

  async ensureDir (path) {
    const encodedPath = this.encodeDestination(path)
    return this.enqueue(() => this.client.ensureDir(encodedPath))
  }

  async list (path) {
    const encodedPath = this.encodeString(path)
    const result = await this.enqueue(() => this.client.list(encodedPath))
    return result.map(item => ({
      ...item,
      name: this.decodeString(item.name)
    }))
  }

  async lastMod (path) {
    if (this.mdtmUnsupported || /[\r\n]/.test(path)) return
    try {
      return await this.enqueue(() => this.client.lastMod(this.encodeString(path)))
    } catch (err) {
      if (!(err instanceof ftp.FTPError)) throw err
      // A file or directory can reject MDTM even when other entries support it.
      if ([500, 502, 504].includes(err.code)) this.mdtmUnsupported = true
    }
  }

  async rename (path, newPath) {
    const encodedPath = this.encodeString(path)
    const encodedNewPath = this.encodeString(newPath)
    return this.enqueue(() => this.client.rename(encodedPath, encodedNewPath))
  }

  async close () {
    return this.enqueue(() => this.client.close())
  }

  async uploadFrom (readable, remotePath) {
    const encodedPath = this.encodeDestination(remotePath)
    return this.enqueue(() => this.client.uploadFrom(readable, encodedPath))
  }

  // Only a positive result is conclusive. LIST can omit dotfiles, and
  // some servers answer only one of SIZE and MDTM for a particular file.
  async hasEntry (remotePath) {
    const encodedPath = this.encodeDestination(remotePath)
    const size = await this.enqueue(() => this.client.size(encodedPath)).catch(ignoreUnavailableMetadata)
    if (size !== undefined || await this.lastMod(remotePath)) return true
    const list = await this.list(posix.dirname(remotePath)).catch(ignoreUnavailableMetadata)
    const name = posix.basename(remotePath)
    return list?.some(item => item.name === name) ?? false
  }

  async appendFrom (readable, remotePath) {
    const encodedPath = this.encodeDestination(remotePath)
    return this.enqueue(() => this.client.appendFrom(readable, encodedPath))
  }

  async downloadTo (writable, remotePath) {
    const encodedPath = this.encodeString(remotePath)
    return this.enqueue(() => this.client.downloadTo(writable, encodedPath))
  }

  async cd (path) {
    const encodedPath = this.encodeString(path)
    return this.enqueue(() => this.client.cd(encodedPath))
  }

  trackProgress (handler) {
    if (!handler) return this.client.trackProgress()
    let totalOverhead = 0
    let lastSocket
    return this.client.trackProgress(info => {
      const socket = this.client.ftp.dataSocket
      const overhead = tunnelOverhead.get(socket) || 0
      if (socket !== lastSocket) {
        totalOverhead += overhead
        lastSocket = socket
      }
      handler({ ...info, bytes: info.bytes - overhead, bytesOverall: info.bytesOverall - totalOverhead })
    })
  }
}

module.exports = FtpClientWrapper
