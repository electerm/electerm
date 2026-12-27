// One WebRTC connection per invitation. Wait for all host candidates so the
// local TLS socket only has to exchange one offer and one answer.
async function description (pc) {
  await pc.setLocalDescription()
  if (pc.iceGatheringState !== 'complete') {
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

export function remotePeer (update, video) {
  const id = window.crypto.randomUUID()
  const pc = new window.RTCPeerConnection({ iceServers: [] })
  const call = (action, data) => window.pre.runGlobalAsync('remoteDesktop', action, id, data)
  let stream, channel, timer
  let closed = false
  let connected = false
  const unsubscribe = window.api.onRemoteDesktop(({ id: target, type, value, stopped }) => {
    if (target !== id || closed) return
    if (type === 'closed') return close(value, stopped)
    if (type === 'authenticated') {
      connecting(value.viewer)
      return share(value.sdp)
    }
    if (type === 'answer') {
      connecting()
      pc.setRemoteDescription({ type, sdp: value }).catch(fail)
    } else update(type, value)
  })

  function close (reason, stopped = false) {
    if (closed) return
    closed = true
    if (connected) window.store.remoteConnectionCount--
    unsubscribe()
    clearTimeout(timer)
    call('stop').catch(() => {})
    stream?.getTracks().forEach(track => track.stop())
    pc.close()
    if (video) video.srcObject = null
    if (reason) update('closed', reason, stopped)
  }

  function fail (err) {
    close(err.message.replace(/^Error invoking remote method 'async': Error: /, ''))
  }

  function connecting (viewer) {
    update('connecting', viewer)
    timer = setTimeout(() => close('Direct connection failed. Check the LAN and UDP firewall settings.'), 20000)
  }

  pc.onconnectionstatechange = () => {
    if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) close('Connection ended.')
  }

  function bind (data) {
    channel = data
    channel.onclose = () => close('Control channel closed.')
    channel.onopen = () => {
      if (closed || connected) return
      // Hosts and viewers both open a control channel after authentication.
      connected = true
      window.store.remoteConnectionCount++
      clearTimeout(timer)
      update('connected')
    }
  }

  async function connect (host, port, password) {
    try {
      pc.addTransceiver('video', { direction: 'recvonly' })
      pc.ontrack = ({ streams }) => { video.srcObject = streams[0] }
      bind(pc.createDataChannel('input'))
      const sdp = await description(pc)
      if (!closed) await call('connect', { host, port, sdp, password })
    } catch (err) { fail(err) }
  }

  function send (message) {
    if (closed || channel?.readyState !== 'open') return
    if (message.type === 'move' && channel.bufferedAmount > 4096) return
    channel.send(JSON.stringify(message))
  }

  async function share (sdp) {
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { max: 30 } },
        audio: false
      })
      if (closed) return stream.getTracks().forEach(track => track.stop())
      const [track] = stream.getVideoTracks()
      track.contentHint = 'detail'
      track.onended = () => close('Screen capture stopped.', true)
      pc.ondatachannel = ({ channel: data }) => {
        if (channel || data.label !== 'input') return data.close()
        bind(data)
        data.onmessage = ({ data }) => {
          if (closed || typeof data !== 'string' || data.length > 512) return
          try {
            call('input', JSON.parse(data)).catch(fail)
          } catch {}
        }
      }
      await pc.setRemoteDescription({ type: 'offer', sdp })
      pc.addTrack(track, stream)
      const answer = await description(pc)
      if (!closed) await call('answer', answer)
    } catch (err) { fail(err) }
  }

  return {
    setFocus: active => call('focus', active).catch(fail),
    listen: (host, port) => call('listen', { host, port }).catch(fail),
    connect,
    send,
    close
  }
}
