import { readNativeKeyLayout } from '../shortcuts/native-hotkey.ts'
import { captureConstraints, isQuality, videoQualityControl, type Quality } from './video-quality.ts'
import { errorText } from '../../common/error-text.ts'
import * as remoteDesktop from '../../services/remote-desktop.ts'
import type { ListenOptions, PasswordMode, RemoteInput, RemoteInvitation, RemoteLimit, TrustedServer } from '../../types/remote-desktop'

type CloseReason = string | RemoteLimit
type Disconnect = (reason: string) => void
type ControlMessage = RemoteInput | { type: 'quality', value: Quality }

export type PeerUpdate =
  | [step: 'connecting' | 'connected']
  | [step: 'closed', reason: CloseReason, stopped: boolean]
  | [step: 'quality', value: Quality]
  | [step: 'verifyServer', identity: TrustedServer]
  | [step: 'notice', notice: RemoteLimit]
  | [step: 'paired', value: undefined]
  | [step: 'invitation', invitation: RemoteInvitation]
  | [step: 'listening', mode: PasswordMode]

// The data channel is untyped. The desktop checks key names and coordinate
// ranges before applying input.
function isControlMessage (message: unknown): message is ControlMessage {
  if (!message || typeof message !== 'object' || !('type' in message)) return false
  if (message.type === 'quality') return 'value' in message && isQuality(message.value)
  if (message.type === 'release') return true
  if (message.type === 'key') {
    return 'code' in message && typeof message.code === 'string' && 'down' in message && typeof message.down === 'boolean'
  }
  if (!('x' in message) || typeof message.x !== 'number' || !('y' in message) || typeof message.y !== 'number') return false
  if (message.type === 'button') {
    return 'button' in message && typeof message.button === 'number' && 'down' in message && typeof message.down === 'boolean' &&
      (!('clicks' in message) || typeof message.clicks === 'number')
  }
  if (message.type === 'wheel') {
    return 'dx' in message && typeof message.dx === 'number' && 'dy' in message && typeof message.dy === 'number'
  }
  return message.type === 'move'
}

// Keep live peer handles outside the UI store. A reconnect in the same tab
// has a new id, so a stale disconnect action cannot close its replacement.
const activePeers = new Map<string, Disconnect>()

export function disconnectSession (id: string, reason: string) {
  activePeers.get(id)?.(reason)
}

// LAN uses one offer/answer. Internet peers send ICE candidates as they arrive.
async function description (pc: globalThis.RTCPeerConnection, trickle = false) {
  await pc.setLocalDescription()
  if (!trickle && pc.iceGatheringState !== 'complete') {
    await new Promise<void>(resolve => {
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
  return pc.localDescription!.sdp
}

export function remotePeer (update: (...event: PeerUpdate) => void, video?: globalThis.HTMLVideoElement, tabId?: string) {
  const id = window.crypto.randomUUID()
  const pc = new window.RTCPeerConnection({ iceServers: [] })
  const peer = remoteDesktop.peer(id)
  let stream: globalThis.MediaStream | undefined
  let channel: globalThis.RTCDataChannel | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let address: string | undefined
  let unwatchLayout: (() => void) | undefined
  let relayLimit: 'allocations' | 'relayCapacity' | undefined
  let closed = false
  let internet = false
  let sent = false
  let received = false
  const localCandidates: globalThis.RTCIceCandidateInit[] = []
  const remoteCandidates: globalThis.RTCIceCandidateInit[] = []
  const unsubscribe = remoteDesktop.onRemoteDesktop(({ id: target, type, value, stopped }) => {
    if (target !== id || closed) return
    // A broker can report a rejected TURN candidate from either endpoint.
    // Like local ICE errors, it only matters if no working route opens.
    if (type === 'notice' && (value.limit === 'allocations' || value.limit === 'relayCapacity')) {
      if (!activePeers.has(id)) relayLimit = value.limit
      return
    }
    if (type === 'closed') {
      if (!value || typeof value === 'string') return close(value, stopped)
      // Localize common session events and preserve diagnostic text from the OS.
      if ('messageKey' in value) return close(window.translate(value.messageKey), stopped)
      if (!stopped && value.limit === 'setup' && relayLimit && !activePeers.has(id)) {
        return close({ limit: relayLimit })
      }
      return close(value, stopped)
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
    } else if (type === 'verifyServer') update(type, value)
    else if (type === 'notice') update(type, value)
    else if (type === 'paired') update(type, value)
    else if (type === 'invitation') update(type, value)
    else if (type === 'listening') update(type, value)
  })

  function configure (iceServers?: globalThis.RTCIceServer[]) {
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
      if (sent) peer.candidate(value).catch(fail)
      else localCandidates.push(value)
    }
  }

  async function sendDescription (sendSdp: (sdp: string) => Promise<void>) {
    const sdp = await description(pc, internet)
    if (closed) return
    await sendSdp(sdp)
    sent = true
    for (const candidate of localCandidates.splice(0)) await peer.candidate(candidate)
  }

  async function receiveDescription (type: 'offer' | 'answer', sdp: string) {
    await pc.setRemoteDescription({ type, sdp })
    received = true
    for (const candidate of remoteCandidates.splice(0)) await pc.addIceCandidate(candidate)
  }

  async function offer (iceServers: globalThis.RTCIceServer[]) {
    try {
      configure(iceServers)
      await sendDescription(peer.offer)
    } catch (err) { fail(err) }
  }

  function close (reason?: CloseReason, stopped = false) {
    if (closed) return
    closed = true
    if (activePeers.delete(id)) {
      window.store.remoteSessions = window.store.remoteSessions.filter(session => session.id !== id)
    }
    unsubscribe()
    unwatchLayout?.()
    clearTimeout(timer)
    peer.stop({ retry: !video && !!reason && !stopped && typeof reason === 'string' }).catch(() => {})
    stream?.getTracks().forEach(track => track.stop())
    pc.close()
    if (video) video.srcObject = null
    if (reason) update('closed', reason, stopped)
  }

  function fail (err: unknown) {
    close(errorText(err).replace(/^Error invoking remote method 'async': Error: /, ''))
  }

  function connecting () {
    update('connecting')
    timer = setTimeout(() => setupFailed(window.translate('remoteTimedOut')), 20000)
  }

  function setupFailed (reason: string) {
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

  function bind (data: globalThis.RTCDataChannel, setQuality?: ReturnType<typeof videoQualityControl>) {
    channel = data
    channel.onclose = () => close('Control channel closed.')
    channel.onmessage = ({ data }) => {
      if (closed || typeof data !== 'string' || data.length > 512) return
      let message: unknown
      try { message = JSON.parse(data) } catch { return }
      if (!isControlMessage(message)) return
      if (message.type === 'quality') {
        if (video) update('quality', message.value)
        else setQuality?.(message.value)
      } else if (!video) peer.input(message).catch(fail)
    }
    channel.onopen = () => {
      if (closed || activePeers.has(id)) return
      // Hosts and viewers both open a control channel after authentication.
      activePeers.set(id, close)
      window.store.remoteSessions.push({ id, incoming: !video, address, tabId, connectedAt: Date.now() })
      clearTimeout(timer)
      if (internet || !video) peer.active().catch(fail)
      update('connected')
    }
  }

  async function connect (host: string, port: number | string, password: string, room?: string, remoteFingerprint?: string) {
    address = `${host}:${port}`
    try {
      pc.addTransceiver('video', { direction: 'recvonly' })
      pc.ontrack = ({ streams }) => { if (video) video.srcObject = streams[0] }
      bind(pc.createDataChannel('input'))
      if (room) {
        internet = true
        await peer.connect({ server: address, room, password, remoteFingerprint })
        return
      }
      // LAN listeners require numeric ports. Never coerce a saved string
      // into a different destination, or rewrite a server address above.
      if (typeof port !== 'number') throw new Error('Use a private IPv4 address and a port between 1 and 65535.')
      const sdp = await description(pc)
      if (!closed) await peer.connect({ host, port, sdp, password })
    } catch (err) { fail(err) }
  }

  function send (message: ControlMessage) {
    if (closed || channel?.readyState !== 'open') return
    if (message.type === 'move' && channel.bufferedAmount > 4096) return
    channel.send(JSON.stringify(message))
  }

  async function share (sdp: string, iceServers?: globalThis.RTCIceServer[]) {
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
          await peer.layout(Object.fromEntries(next)).catch(fail)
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
      await sendDescription(peer.answer)
    } catch (err) { fail(err) }
  }

  return {
    id,
    setFocus: (active: boolean) => peer.focus(active).catch(fail),
    listen (options: ListenOptions) {
      internet = options.server !== undefined
      return peer.listen(options).catch(fail)
    },
    connect,
    trust: (fingerprint: string) => peer.trustServer(fingerprint).catch(fail),
    send,
    close
  }
}
