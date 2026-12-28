// The broker pairs outbound WebSockets. Only the two desktop apps terminate
// the inner TLS connection, so OPAQUE proofs bind to the same TLS exporter.
const tls = require('node:tls')
const { Duplex } = require('node:stream')
const { once } = require('node:events')
const WebSocket = require('ws')
const { certificate, checkSdp } = require('./remote-signaling')
const { hostLogin, viewerLogin, createTemporaryPassword } = require('./remote-password')

const official = 'remote.electerm.org'
const protocol = 'electerm-remote/internet/1'
const options = { minVersion: 'TLSv1.3', ALPNProtocols: [protocol] }
const roomId = /^[a-f0-9]{32}$/
const disconnected = { messageKey: 'remotePeerDisconnected' }
const failed = { messageKey: 'remoteAuthenticationFailed' }
const timeout = { messageKey: 'remoteTimedOut' }
const reasons = {
  4401: 'The session time limit was reached. Start a new invitation to reconnect.',
  4404: 'Invitation unavailable. Ask the host for a new invitation.',
  4408: 'Invitation or connection setup timed out.',
  4429: 'All sessions are in use. Try again later or deploy a custom server at github.com/electerm/electerm-remote-server.'
}

function endpoint (address) {
  if (address === 'official') return { host: official, port: 443 }
  if (typeof address !== 'string' || address.length > 259 || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(address)) {
    throw new Error('Enter a server hostname and optional port.')
  }
  const [host, raw = '443'] = address.toLowerCase().split(':')
  const port = Number(raw)
  if (!port || port > 65535 || host.split('.').some(s => !s || s.length > 63 || /^-|-$/.test(s))) {
    throw new Error('Invalid server address or port.')
  }
  return { host, port }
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

function createInternet (address, notify, approve) {
  const { host, port } = endpoint(address)
  const server = host + ':' + port
  const scheme = host === '127.0.0.1' ? 'ws' : 'wss'
  let ws, tunnel, peer, timer, watchdog, limit, seconds, login, keys, invitation
  let closed = false
  let authenticated = false
  let hosting = false
  let exchanged = false
  let active = false
  let started = false
  let waiting = false

  function close (reason) {
    if (closed) return
    closed = true
    clearTimeout(timer)
    clearTimeout(watchdog)
    clearTimeout(limit)
    peer?.destroy()
    tunnel?.destroy()
    ws?.close()
    notify('closed', reason || disconnected)
  }

  function deadline (ms) {
    clearTimeout(timer)
    timer = setTimeout(() => close(timeout), ms)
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
      const listener = tls.createServer({ ...options, ...keys })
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
    if (peer.alpnProtocol !== protocol) return close(failed)
    if (!hosting) send(login.start(false))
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
            login = hostLogin(peer, invitation.registration(), message)
            send(login.loginResponse)
          } else {
            login = login.finish(peer, message)
            send(login.request)
          }
        } else if (step === 1) {
          if (hosting) {
            const proof = login.finish(message)
            if (!await approve(server, seconds) || closed) return close('Sharing declined.')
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

  function open (hello) {
    if (closed) return
    deadline(15000)
    ws = new WebSocket(scheme + '://' + server + '/v1', {
      perMessageDeflate: false, maxPayload: 128 * 1024, handshakeTimeout: 10000
    })
    ws.on('open', () => {
      heartbeat()
      ws.send(JSON.stringify(hello))
    })
    ws.on('ping', heartbeat)
    ws.on('close', code => close(reasons[code] || (tunnel && !authenticated ? failed : disconnected)))
    ws.on('error', err => close('Remote server connection failed. ' + err.message))
    ws.on('message', data => {
      try {
        if (closed) return
        if (Buffer.isBuffer(data) && tunnel) return tunnel.push(data)
        if (typeof data !== 'string' || data.length > 16384) return close(disconnected)
        const msg = JSON.parse(data)
        if (msg.type === 'started' && active && !started) {
          started = true
          clearTimeout(timer)
          limit = setTimeout(() => close(reasons[4401]), seconds * 1000)
          notify('lease', seconds)
          return
        }
        if (tunnel || !Number.isInteger(msg.seconds) || msg.seconds < 1 || msg.seconds > 86400) return close(disconnected)
        seconds = host === official ? Math.min(msg.seconds, 300) : msg.seconds
        if (msg.type === 'waiting' && hosting && !waiting && typeof msg.room === 'string' && roomId.test(msg.room)) {
          waiting = true
          deadline(30 * 60 * 1000)
          const link = 'electerm-remote://' + server + '/join/' + msg.room
          notify('invitation', { link, seconds, password: invitation.display().password })
        } else if (msg.type === 'paired' && (!hosting || waiting)) {
          deadline(60000)
          negotiate(iceConfiguration(msg.iceServers)).catch(() => close(authenticated ? disconnected : failed))
        } else close(disconnected)
      } catch { close(disconnected) }
    })
  }

  async function listen () {
    hosting = true
    invitation = createTemporaryPassword()
    keys = await certificate()
    await require('@serenity-kit/opaque').ready
    open({ type: 'host' })
  }

  async function connect (room, password) {
    if (typeof room !== 'string' || !roomId.test(room)) throw new Error('Invalid invitation.')
    login = await viewerLogin(password)
    open({ type: 'join', room })
  }

  function description (sdp) {
    if (authenticated && !exchanged) {
      send(checkSdp(sdp))
      exchanged = true
    }
  }

  return {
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

module.exports = { createInternet, endpoint }
