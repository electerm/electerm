import { readNativeKeyLayout } from '../shortcuts/native-hotkey.js'
import { captureConstraints, isQuality, videoQualityControl } from './video-quality.js'

// Keep live peer handles outside the UI store. A reconnect in the same tab
// has a new id, so a stale disconnect action cannot close its replacement.
const activePeers = new Map()

export function disconnectSession (id, reason) {
  activePeers.get(id)?.(reason)
}

// LAN uses one offer/answer. Internet peers send ICE candidates as they arrive.
async function description (pc, trickle) {
  await pc.setLocalDescription()
  if (!trickle && pc.iceGatheringState !== 'complete') {
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer)
        pc.onicegatheringstatechange = null
        resolve()
      }
      const timer = setTimeout(finish, 4000)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') finish()
      }
    })
  }
  return pc.localDescription.sdp
}

export function remotePeer (update, video, tabId) {
  const id = window.crypto.randomUUID()
  const pc = new window.RTCPeerConnection({ iceServers: [] })
  const call = (action, data) => window.pre.runGlobalAsync('remoteDesktop', action, id, data)
  let stream, channel, timer, address, unwatchLayout
  let relayLimit
  let closed = false
  let internet = false
  let sent = false
  let received = false
  const localCandidates = []
  const remoteCandidates = []
  const unsubscribe = window.api.onRemoteDesktop(({ id: target, type, value, stopped }) => {
    if (target !== id || closed) return
    // A broker can report a rejected TURN candidate from either endpoint.
    // Like local ICE errors, it only matters if no working route opens.
    if (type === 'notice' && (value.limit === 'allocations' || value.limit === 'relayCapacity')) {
      if (!activePeers.has(id)) relayLimit = value.limit
      return
    }
    if (type === 'closed') {
      if (!stopped && value?.limit === 'setup' && relayLimit && !activePeers.has(id)) {
        return close({ limit: relayLimit })
      }
      // Localize common session events and preserve diagnostic text from the OS.
      return close(value?.messageKey ? window.translate(value.messageKey) : value, stopped)
    }
    if (type === 'offerNeeded') return offer(value)
    if (type === 'candidate') {
      if (received) pc.addIceCandidate(value).catch(fail)
      else remoteCandidates.push(value)
      return
    }
    if (type === 'lease') {
      const session = window.store.remoteSessions.find(session => session.id === id)
      if (session) session.expiresAt = Date.now() + value * 1000
      return
    }
    if (type === 'authenticated') {
      address = value.viewer
      connecting()
      return share(value.sdp, value.iceServers)
    }
    if (type === 'answer') {
      connecting()
      receiveDescription(type, value).catch(fail)
    } else update(type, value)
  })

  function configure (iceServers) {
    // Browsers may try multiple TURN URLs even when a direct route works.
    // Only surface an allocation error if setup actually fails.
    pc.onicecandidateerror = ({ errorCode }) => {
      if (errorCode === 486) relayLimit = 'allocations'
      if (errorCode === 508) relayLimit = 'relayCapacity'
    }
    pc.setConfiguration({ iceServers })
    pc.onicecandidate = ({ candidate }) => {
      if (closed || !candidate) return
      const value = candidate.toJSON()
      if (sent) call('candidate', value).catch(fail)
      else localCandidates.push(value)
    }
  }

  async function sendDescription (type) {
    const sdp = await description(pc, internet)
    if (closed) return
    await call(type, sdp)
    sent = true
    for (const candidate of localCandidates.splice(0)) await call('candidate', candidate)
  }

  async function receiveDescription (type, sdp) {
    await pc.setRemoteDescription({ type, sdp })
    received = true
    for (const candidate of remoteCandidates.splice(0)) await pc.addIceCandidate(candidate)
  }

  async function offer (iceServers) {
    try {
      configure(iceServers)
      await sendDescription('offer')
    } catch (err) { fail(err) }
  }

  function close (reason, stopped = false) {
    if (closed) return
    closed = true
    if (activePeers.delete(id)) {
      window.store.remoteSessions = window.store.remoteSessions.filter(session => session.id !== id)
    }
    unsubscribe()
    unwatchLayout?.()
    clearTimeout(timer)
    call('stop', { retry: !video && !!reason && !stopped && !reason.limit }).catch(() => {})
    stream?.getTracks().forEach(track => track.stop())
    pc.close()
    if (video) video.srcObject = null
    if (reason) update('closed', reason, stopped)
  }

  function fail (err) {
    close(err.message.replace(/^Error invoking remote method 'async': Error: /, ''))
  }

  function connecting () {
    update('connecting')
    timer = setTimeout(() => setupFailed(window.translate('remoteTimedOut')), 20000)
  }

  function setupFailed (reason) {
    if (internet && relayLimit) return close({ limit: relayLimit })
    if (internet && reason === window.translate('remoteTimedOut')) return close({ limit: 'setup', amount: 20 })
    // Report transport states only. SDP and candidate details can expose LAN addresses.
    const dtls = pc.sctp?.transport?.state || 'new'
    const hint = ['checking', 'disconnected', 'failed'].includes(pc.iceConnectionState)
      ? (internet ? ' Direct connection failed. Check the server TURN configuration.' : ' Check the LAN and UDP firewall settings.')
      : ''
    close(`${reason} (WebRTC: ICE ${pc.iceConnectionState}, DTLS ${dtls})${hint}`)
  }

  pc.onconnectionstatechange = () => {
    const state = pc.connectionState
    if (closed || !['failed', 'disconnected', 'closed'].includes(state)) return
    // ICE can recover before the control channel opens. Keep the original
    // setup deadline, but release held input immediately in an active session.
    if (activePeers.has(id)) return close(window.translate('connectionEnded'))
    if (state !== 'disconnected') setupFailed(window.translate('connectionEnded'))
  }

  function bind (data, setQuality) {
    channel = data
    channel.onclose = () => close('Control channel closed.')
    channel.onmessage = ({ data }) => {
      if (closed || typeof data !== 'string' || data.length > 512) return
      let message
      try { message = JSON.parse(data) } catch { return }
      if (message?.type === 'quality') {
        if (!isQuality(message.value)) return
        if (video) update('quality', message.value)
        else setQuality(message.value)
      } else if (!video) call('input', message).catch(fail)
    }
    channel.onopen = () => {
      if (closed || activePeers.has(id)) return
      // Hosts and viewers both open a control channel after authentication.
      activePeers.set(id, close)
      window.store.remoteSessions.push({ id, incoming: !video, address, tabId, connectedAt: Date.now() })
      clearTimeout(timer)
      if (internet || !video) call('active').catch(fail)
      update('connected')
    }
  }

  async function connect (host, port, password, room, remoteFingerprint) {
    address = `${host}:${port}`
    try {
      pc.addTransceiver('video', { direction: 'recvonly' })
      pc.ontrack = ({ streams }) => { video.srcObject = streams[0] }
      bind(pc.createDataChannel('input'))
      if (room) {
        internet = true
        await call('connect', { server: address, room, password, remoteFingerprint })
        return
      }
      const sdp = await description(pc)
      if (!closed) await call('connect', { host, port, sdp, password })
    } catch (err) { fail(err) }
  }

  function send (message) {
    if (closed || channel?.readyState !== 'open') return
    if (message.type === 'move' && channel.bufferedAmount > 4096) return
    channel.send(JSON.stringify(message))
  }

  async function share (sdp, iceServers) {
    try {
      if (internet) configure(iceServers)
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: captureConstraints(),
        audio: false
      })
      if (closed) return stream.getTracks().forEach(track => track.stop())
      const [track] = stream.getVideoTracks()
      track.contentHint = 'detail'
      track.onended = () => close('Screen capture stopped.', true)
      // The viewer sends physical key positions. RobotJS looks up printable
      // characters in the host layout, which may be QWERTZ or AZERTY.
      let latest = 0
      async function refreshLayout () {
        const request = ++latest
        const next = await readNativeKeyLayout()
        if (!closed && request === latest && next) {
          await call('layout', Object.fromEntries(next)).catch(fail)
        }
      }
      const keyboard = navigator.keyboard
      keyboard?.addEventListener?.('layoutchange', refreshLayout)
      window.addEventListener('focus', refreshLayout)
      unwatchLayout = () => {
        keyboard?.removeEventListener?.('layoutchange', refreshLayout)
        window.removeEventListener('focus', refreshLayout)
      }
      await refreshLayout()
      if (closed) return
      await receiveDescription('offer', sdp)
      const sender = pc.addTrack(track, stream)
      const setQuality = videoQualityControl(track, sender, value => send({ type: 'quality', value }))
      pc.ondatachannel = ({ channel: data }) => {
        if (channel || data.label !== 'input') return data.close()
        bind(data, setQuality)
      }
      await sendDescription('answer')
    } catch (err) { fail(err) }
  }

  return {
    id,
    setFocus: active => call('focus', active).catch(fail),
    listen (options) {
      internet = options.server !== undefined
      return call('listen', options).catch(fail)
    },
    connect,
    trust: fingerprint => call('trustServer', fingerprint).catch(fail),
    send,
    close
  }
}
