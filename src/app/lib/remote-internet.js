// The broker pairs outbound WebSockets. Only the two desktop apps terminate
// the inner TLS connection, so OPAQUE proofs bind to the same TLS exporter.
const tls = require('node:tls')
const { createHash } = require('node:crypto')
const { Duplex } = require('node:stream')
const { once } = require('node:events')
const WebSocket = require('ws')
const trust = require('./remote-trust')
const { parseRemoteServer, canPinRemoteServer, isRemoteFingerprint } = require('../common/parse-quick-connect')
const { certificate, checkSdp } = require('./remote-signaling')
const { hostLogin, viewerLogin, hostKey, createTemporaryPassword } = require('./remote-password')

const official = 'remote.electerm.org'
const protocol = 'electerm-remote/internet/1'
const dualProtocol = 'electerm-remote/internet/2'
const options = { minVersion: 'TLSv1.3', ALPNProtocols: [dualProtocol, protocol] }
const staticRoom = /^[a-f0-9]{64}$/
const roomId = /^[a-f0-9]{32}$/
const disconnected = { messageKey: 'remotePeerDisconnected' }
const failed = { messageKey: 'remoteAuthenticationFailed' }
const timeout = { messageKey: 'remoteTimedOut' }
// Only forward known categories and bounded numbers from a custom broker.
// Never display a server-supplied close reason or URL as a trusted notice.
function limitReason (code, reason, seconds) {
  const [, kind, raw] = /^([a-z]+)(?::([1-9]\d{0,6}))?$/.exec(String(reason)) || []
  const amount = Number(raw) || undefined
  switch (code) {
    case 4400:
      if (['bytes', 'frames', 'buffer', 'limit'].includes(kind)) return { limit: kind, amount }
      break
    case 4401: return { limit: 'expired', amount: seconds || amount }
    case 4408:
      return { limit: ['invitation', 'setup', 'hello'].includes(kind) ? kind : 'timeout', amount }
    case 4420: return { limit: 'daily', amount }
    case 4429: return { limit: ['waiting', 'connections'].includes(kind) ? kind : 'sessions', amount }
    case 4503: return { limit: 'meter' }
    case 1009: return { limit: 'size' }
  }
}

function endpoint (address) {
  if (address === 'official') return { host: official, port: 443 }
  const server = parseRemoteServer(address)
  if (!server) throw new Error('Enter an IPv4 address or hostname and an optional port.')
  return server
}

function pinSuffix (pin) {
  return pin ? '#sha256=' + pin : ''
}

async function staticAddress (server, pin) {
  const key = await hostKey(server)
  const room = createHash('sha256').update(key).digest('hex')
  return { key, room, link: 'electerm-remote://' + server + '/host/' + room + pinSuffix(pin) }
}

async function staticLink (address) {
  const { host, port } = endpoint(address)
  const server = host + ':' + port
  const pin = canPinRemoteServer(host) && await trust.lookup(server)
  return (await staticAddress(server, pin)).link
}

function iceConfiguration (list) {
  if (!Array.isArray(list) || list.length > 8) throw new Error('Invalid ICE configuration.')
  return list.map(({ urls, username, credential }) => {
    if (!Array.isArray(urls) || urls.length > 8 || !urls.every(url =>
      typeof url === 'string' && /^(stun|turn|turns):[a-z0-9.-]{1,253}:\d{1,5}(\?transport=(tcp|udp))?$/i.test(url))) {
      throw new Error('Invalid ICE server.')
    }
    if (username === undefined && credential === undefined) return { urls }
    if (typeof username !== 'string' || typeof credential !== 'string' ||
      username.length > 512 || credential.length > 512) throw new Error('Invalid ICE credentials.')
    return { urls, username, credential }
  })
}

function createInternet (address, notify, { unattended = false, expected } = {}) {
  const { host, port } = endpoint(address)
  const server = host + ':' + port
  const scheme = host === '127.0.0.1' ? 'ws' : 'wss'
  if (expected != null && expected !== '' && (!canPinRemoteServer(host) || !isRemoteFingerprint(expected))) {
    throw new Error('Invalid remote server fingerprint.')
  }
  const controller = new AbortController()
  let pending, pin
  let ws, tunnel, peer, timer, watchdog, limit, seconds, login, keys, credentials, reusable
  let closed = false
  let authenticated = false
  let hosting = false
  let exchanged = false
  let active = false
  let started = false
  let waiting = false
  const notices = new Set()

  function close (reason, stopped = false) {
    if (closed) return
    closed = true
    controller.abort()
    pending = null
    clearTimeout(timer)
    clearTimeout(watchdog)
    clearTimeout(limit)
    peer?.destroy()
    tunnel?.destroy()
    ws?.close()
    notify('closed', reason || disconnected, stopped)
  }

  function deadline (ms, reason = timeout) {
    clearTimeout(timer)
    timer = setTimeout(() => close(reason), ms)
  }

  function heartbeat () {
    clearTimeout(watchdog)
    watchdog = setTimeout(() => close(disconnected), 45000)
  }

  function send (message) {
    if (!closed) peer.write(JSON.stringify(message) + '\n')
  }

  async function negotiate (iceServers) {
    tunnel = new Duplex({
      read () {},
      write (data, encoding, done) {
        ws.send(data, { binary: true }, done)
      }
    })
    tunnel.on('error', () => close(disconnected))
    if (hosting) {
      const ALPNProtocols = credentials.record && credentials.temporary ? options.ALPNProtocols : [protocol]
      const listener = tls.createServer({ ...options, ...keys, ALPNProtocols })
      listener.on('tlsClientError', () => close(failed))
      const connected = once(listener, 'secureConnection')
      listener.emit('connection', tunnel)
      const [socket] = await connected
      peer = socket
    } else {
      // The outer wss certificate is always verified. The ephemeral inner
      // certificate is authenticated by the existing OPAQUE channel proofs.
      peer = tls.connect({ ...options, socket: tunnel, rejectUnauthorized: false })
      await once(peer, 'secureConnect')
    }
    if (closed) return peer.destroy()
    if (!options.ALPNProtocols.includes(peer.alpnProtocol)) return close(failed)
    const dual = peer.alpnProtocol === dualProtocol
    if (!hosting) send(login.start(dual))
    let step = 0
    let buffer = ''
    peer.setEncoding('utf8')
    for await (const chunk of peer) {
      buffer += chunk
      if (buffer.length > 128 * 1024) return close(failed)
      while (!closed && buffer.includes('\n')) {
        const end = buffer.indexOf('\n')
        const message = JSON.parse(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
        if (step === 0) {
          if (hosting) {
            const { record, temporary, isCurrent } = credentials
            if (isCurrent && !await isCurrent()) return close('Remote password settings changed.', true)
            login = hostLogin(peer, record || temporary.registration(), message, dual ? temporary.registration() : undefined)
            send(login.loginResponse)
          } else {
            login = login.finish(peer, message)
            send(login.request)
          }
        } else if (step === 1) {
          if (hosting) {
            const proof = login.finish(message)
            const current = credentials.isCurrent
            if (current && !await current()) return close('Remote password settings changed.', true)
            if (closed) return
            send(proof)
          } else {
            login.check(message)
            notify('offerNeeded', iceServers)
          }
          authenticated = true
        } else if (step === 2) {
          const sdp = checkSdp(message)
          if (hosting) notify('authenticated', { viewer: server, sdp, iceServers })
          else notify('answer', sdp)
        } else {
          if (!message || typeof message.candidate !== 'string' || message.candidate.length > 4096) return close(failed)
          notify('candidate', message)
        }
        step++
      }
    }
    close(disconnected)
  }

  async function open (hello) {
    if (closed) return
    if (!canPinRemoteServer(host)) return upgrade(hello)
    deadline(15000)
    const peer = await trust.inspect(host, port, controller.signal)
    const saved = await trust.lookup(server)
    if (closed) return
    if (saved && expected && saved !== expected) throw new Error('Invitation fingerprint conflicts with the trusted server. Ask the host for a verified link.')
    pin = saved || expected
    if (!peer.authorized && !pin) {
      if (unattended) throw new Error('Start sharing manually to verify the server fingerprint.')
      pending = { fingerprint: peer.fingerprint, hello }
      deadline(120000)
      notify('verifyServer', { server, fingerprint: peer.fingerprint })
      return
    }
    upgrade(hello, trust.verifiedOptions(peer, pin))
  }

  async function approve (fingerprint) {
    if (!pending || pending.fingerprint !== fingerprint || closed) return
    const { hello } = pending
    pending = null
    try {
      // The broker can renew its certificate while the prompt is open.
      // Verify the current leaf against the key the user actually saw.
      deadline(15000)
      const peer = await trust.inspect(host, port, controller.signal)
      if (closed) return
      const verification = trust.verifiedOptions(peer, fingerprint)
      await trust.change(server, fingerprint)
      pin = fingerprint
      if (!closed) upgrade(hello, verification)
    } catch (err) { close(err.message) }
  }

  function upgrade (hello, verification, refreshed = false) {
    if (closed) return
    deadline(15000)
    let opened = false
    const socket = new WebSocket(scheme + '://' + server + '/v1', {
      ...verification, perMessageDeflate: false, maxPayload: 128 * 1024, handshakeTimeout: 10000
    })
    ws = socket
    socket.on('open', async () => {
      opened = true
      try {
        // A different window may have confirmed a key during the handshake.
        const current = canPinRemoteServer(host) && await trust.lookup(server)
        if (current && current !== pin) return close('The trusted server fingerprint changed. Reconnect to verify it.')
        if (closed) return
        heartbeat()
        socket.send(JSON.stringify({ ...hello, notices: true }))
      } catch (err) { close(err.message) }
    })
    socket.on('ping', heartbeat)
    socket.on('close', (code, reason) => {
      if (ws !== socket) return
      if (code === 4409) return close('This host is already connected. Try again later.')
      if (code === 4404 && staticRoom.test(hello.room)) return close('Host offline. Ask the host to start sharing on this server.')
      if (code === 4400 && reusable && !waiting) return close('This server does not support static links. Update the server or use a temporary password.')
      if (code === 4404) return close('Invitation unavailable. Ask the host for a new invitation.')
      close(limitReason(code, reason, seconds) || (tunnel && !authenticated ? failed : disconnected))
    })
    socket.on('unexpected-response', (req, res) => {
      res.destroy()
      if (res.statusCode !== 429) return close('Remote server connection failed. HTTP ' + res.statusCode)
      const [kind, number] = String(res.headers['x-electerm-limit']).split(':')
      const amount = /^[1-9]\d{0,6}$/.test(number) ? Number(number) : undefined
      close({ limit: kind === 'connections' ? 'ipConnections' : 'rate', amount })
    })
    socket.on('error', async err => {
      if (closed || ws !== socket) return
      if (opened || refreshed || !verification?.ca || !trust.untrustedLeaf(err.code)) {
        return close('Remote server connection failed. ' + err.message)
      }
      // The leaf used as the trust anchor may have been renewed since the
      // probe. Retry once with a fresh leaf, still requiring the original key.
      ws = null
      try {
        const current = await trust.inspect(host, port, controller.signal)
        upgrade(hello, trust.verifiedOptions(current, pin), true)
      } catch (err) { close(err.message) }
    })
    socket.on('message', data => {
      try {
        if (closed) return
        if (Buffer.isBuffer(data) && tunnel) return tunnel.push(data)
        if (typeof data !== 'string' || data.length > 16384) return close(disconnected)
        const msg = JSON.parse(data)
        if (msg.type === 'notice' && tunnel) {
          if (!['bandwidth', 'allocations', 'relayCapacity'].includes(msg.limit) || notices.has(msg.limit)) return
          notices.add(msg.limit)
          const amount = Number.isInteger(msg.amount) && msg.amount > 0 && msg.amount <= 1000000 ? msg.amount : undefined
          notify('notice', { limit: msg.limit, amount })
          return
        }
        if (msg.type === 'started' && active && !started) {
          started = true
          clearTimeout(timer)
          limit = setTimeout(() => close({ limit: 'expired', amount: seconds }), seconds * 1000)
          notify('lease', seconds)
          return
        }
        if (tunnel || !Number.isInteger(msg.seconds) || msg.seconds < 1 || msg.seconds > 86400) return close(disconnected)
        seconds = host === official ? Math.min(msg.seconds, 300) : msg.seconds
        if (msg.type === 'waiting' && hosting && !waiting && typeof msg.room === 'string') {
          if (reusable ? msg.room !== reusable.room : !roomId.test(msg.room)) return close(disconnected)
          waiting = true
          deadline(30 * 60 * 1000, { limit: 'invitation', amount: 1800 })
          const link = (reusable?.link || 'electerm-remote://' + server + '/join/' + msg.room) + pinSuffix(pin)
          const mode = !reusable ? 'temporary' : credentials.temporary ? 'both' : 'static'
          notify('invitation', { link, seconds, mode, password: credentials.temporary?.display().password })
        } else if (msg.type === 'paired' && (!hosting || waiting)) {
          if (reusable) notify('paired')
          deadline(60000, { limit: 'setup', amount: 60 })
          negotiate(iceConfiguration(msg.iceServers)).catch(() => close(authenticated ? disconnected : failed))
        } else close(disconnected)
      } catch { close(disconnected) }
    })
  }

  async function listen (auth = { temporary: createTemporaryPassword() }) {
    hosting = true
    credentials = auth
    if (auth.record) reusable = await staticAddress(server)
    keys = await certificate()
    await require('@serenity-kit/opaque').ready
    await open(reusable ? { type: 'host-static', key: reusable.key } : { type: 'host' })
  }

  async function connect (room, password) {
    if (typeof room !== 'string' || (!roomId.test(room) && !staticRoom.test(room))) throw new Error('Invalid invitation.')
    login = await viewerLogin(password)
    await open({ type: 'join', room })
  }

  function description (sdp) {
    if (authenticated && !exchanged) {
      send(checkSdp(sdp))
      exchanged = true
    }
  }

  return {
    server,
    approve,
    listen,
    connect,
    close,
    offer: description,
    answer: description,
    candidate (data) {
      if (exchanged) send(data)
    },
    active () {
      if (!closed && exchanged && !active) {
        active = true
        ws.send(JSON.stringify({ type: 'active' }))
      }
    }
  }
}

module.exports = { createInternet, endpoint, limitReason, staticLink }
