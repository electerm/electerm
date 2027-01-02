const iconv = require('iconv-lite')
const log = require('../common/log')
const { pick } = require('../lib/lodash')
const { TerminalBase } = require('./session-base')
const { commonExtends } = require('./session-common')
const globalState = require('./global-state')
const { SshTunnelManager } = require('./ssh-tunnel-manager')
const { createSessionChannels } = require('./session-ssh/session-channels')
const { sshRoute } = require('./file-route')
const { connectFirst } = require('./session-ssh/connect')
const { connectHops, firstHopOptions } = require('./session-ssh/hops')
const { InteractivePrompts } = require('./session-ssh/prompts')
const { prepareX11 } = require('./x11')

const utf8Aliases = new Set(['utf-8', 'utf8', 'utf-8-strict'])

class TerminalSsh extends TerminalBase {
  constructor (options, ws, isTest) {
    super(firstHopOptions(options), ws, isTest)
    this.prompts = new InteractivePrompts(this)
  }

  async init () {
    const { initOptions } = this
    try {
      if (initOptions.x11 === true) await prepareX11(this)
      this.conn = await connectFirst(this)
      if (initOptions.connectionHoppings?.length) {
        await connectHops(this, initOptions.connectionHoppings)
      }
      if (this.isTest) {
        this.kill()
        return
      }
      this.sshRoute = sshRoute(this)
      if (initOptions.enableSsh !== false) {
        await this.startTunnels()
        await this.openShell()
        this.sharedTransport = {
          tabs: new Set([this]),
          connections: new Set([this.conn, ...(this.conns || [])]),
          dispose: this.proxyCommandDispose
        }
      }
      globalState.setSession(this.pid, this)
      return this
    } catch (err) {
      this.kill()
      // Keep peer-supplied names out of the authentication retry decisions.
      if (err?.serverAlgorithms) err.message += `. Server offered: ${err.serverAlgorithms}`
      throw err
    }
  }

  async openSharedShell (options, ws) {
    if (!this.conn || !this.channel || this.channel.destroyed ||
        globalState.getSession(options.uid)) throw new Error('SSH shell unavailable')
    const tab = new TerminalSsh(options, ws)
    // Acquire before opening the channel: the source tab may close while the
    // server is deciding whether to accept another session.
    tab.sharedTransport = this.sharedTransport
    tab.sharedTransport.tabs.add(tab)
    tab.conn = this.conn
    tab.sshRoute = this.sshRoute
    tab.x11Cookie = this.x11Cookie
    tab.tunnelManager = this.tunnelManager
    try {
      await tab.openShell(options.readyTimeout > 0 ? Number(options.readyTimeout) : 15000)
      globalState.setSession(tab.pid, tab)
      ws?.s({ action: 'ssh-tunnel-result', tabId: tab.pid, update: { sshTunnelResults: tab.tunnelManager.list() } })
      return tab
    } catch (err) {
      tab.kill()
      throw err
    }
  }

  async startTunnels () {
    this.tunnelManager = new SshTunnelManager(this.conn)
    for (const tunnel of this.initOptions.sshTunnels || []) {
      if (tunnel?.sshTunnel) await this.tunnelManager.add(tunnel, false)
    }
    const sshTunnelResults = this.tunnelManager.list()
    if (this.ws) {
      this.ws.s({
        update: { sshTunnelResults },
        action: 'ssh-tunnel-result',
        tabId: this.initOptions.srcTabId
      })
    } else {
      this.sshTunnelResults = sshTunnelResults
    }
  }

  async manageTunnel ({ command, tunnelId, tunnel }) {
    if (!this.tunnelManager || !this.conn) throw new Error('SSH session disconnected')
    const transport = this.sharedTransport
    if (command === 'add') {
      if (!tunnel || typeof tunnel.sshTunnel !== 'string') throw new Error('Invalid SSH tunnel')
      await this.tunnelManager.add(tunnel, true)
    } else if (command === 'start' || command === 'stop') {
      await this.tunnelManager.change(command, tunnelId)
    } else if (command === 'remove') {
      await this.tunnelManager.remove(tunnelId)
    } else if (command !== 'list') {
      throw new Error('Unknown tunnel command')
    }
    const sshTunnelResults = this.tunnelManager.list()
    if (command !== 'list' && transport) {
      for (const tab of transport.tabs) {
        if (tab !== this) tab.ws?.s({ action: 'ssh-tunnel-result', tabId: tab.pid, update: { sshTunnelResults } })
      }
    }
    return sshTunnelResults
  }

  shell (conn, window, options, timeout) {
    let timer
    return new Promise((resolve, reject) => {
      if (timeout) timer = setTimeout(() => reject(new Error('SSH shell request timed out')), timeout)
      conn.shell(window, options, (err, channel) => {
        if (err) return reject(err)
        if (process.parentPort && channel.stderr) {
          // Desktop shells display and log one byte stream. ssh2 pushes
          // extended data to a separate Readable, which would reorder it
          // across stdout on resume. Feed both into the same queue before
          // the first shell packet and return its backpressure to ssh2.
          // Each stream still receives its own EOF from the library.
          const push = channel.stderr.push.bind(channel.stderr)
          channel.stderr.push = (data, encoding) => data === null
            ? push(null)
            : channel.push(data, encoding)
        }
        resolve(channel)
      })
    }).finally(() => clearTimeout(timer))
  }

  async openShell (timeout) {
    this.sessionChannels = createSessionChannels(this.conn)
    const { client: conn } = this.sessionChannels
    const { initOptions } = this
    const window = pick(initOptions, ['rows', 'cols', 'term'])
    const options = {
      env: this.getEnv(),
      x11: initOptions.x11 === true ? { cookie: this.x11Cookie } : undefined
    }
    try {
      this.channel = await this.shell(conn, window, options, timeout)
    } catch (err) {
      // ssh2 rejects the entire shell when the server refuses agent forwarding.
      if (err.message !== 'Unable to request agent forwarding' || !conn.config?.allowAgentFwd) throw err
      conn.config.allowAgentFwd = false
      this.channel = await this.shell(conn, window, options, timeout)
    }
    this.setNoDelay(true)
  }

  resize (cols, rows) {
    this.channel?.setWindow(rows, cols)
  }

  get outputStreams () {
    return [this.channel, this.channel?.stderr]
  }

  on (event, cb) {
    if (!this.channel) {
      log.warn('Cannot attach SSH terminal listener without an open shell', this.pid, event)
      return
    }
    for (const stream of this.outputStreams) stream?.on(event, cb)
  }

  off (event, cb) {
    for (const stream of this.outputStreams) stream?.removeListener(event, cb)
  }

  write (data) {
    const encode = this.connectOptions?.encode || this.initOptions?.encode
    if (encode && !utf8Aliases.has(encode.toLowerCase()) && typeof data === 'string') {
      try {
        data = iconv.encode(data, encode)
      } catch (e) {
        log.warn('iconv encode failed, falling back to raw write:', e.message)
      }
    }
    this.channel?.write(data)
  }

  setNoDelay (noDelay = true) {
    try {
      this.conn?.setNoDelay?.(noDelay)
    } catch (e) {
      log.warn('failed to set ssh noDelay', e)
    }
  }

  kill () {
    this.prompts.abort()
    this.sessionChannels?.close()
    delete this.channel
    const transport = this.sharedTransport
    transport?.tabs.delete(this)
    if (!transport?.tabs.size) {
      const connections = transport?.connections || new Set([this.conn, ...(this.conns || []), this.nextConn])
      for (const conn of connections) conn?.end()
      const dispose = transport ? transport.dispose : this.proxyCommandDispose
      dispose?.()
    }
    this.sharedTransport = null
    this.sessionLogger?.destroy()
    delete this.sessionLogger
    this._vtTerm?.dispose()
    delete this._vtTerm
    // A failed attempt can have the same pid as a working session.
    if (globalState.getSession(this.pid) === this) this.onEndConn()
    delete this.ws
    this.conn = null
    this.conns = null
    this.nextConn = null
    this.proxyCommandDispose = null
    this.initOptions = null
    this.connectOptions = null
  }
}

commonExtends(TerminalSsh)

exports.session = (options, ws) => new TerminalSsh(options, ws).init()

exports.test = async (options, ws) => {
  try {
    await new TerminalSsh(options, ws, true).init()
    return true
  } catch (err) {
    if (err?.code === 'ERR_SSH_ALGORITHMS') throw err
    log.error('test ssh error', err)
    return false
  }
}
