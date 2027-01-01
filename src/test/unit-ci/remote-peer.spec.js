const { test } = require('node:test')
const assert = require('node:assert/strict')

test('Remote limits capture and sender settings to known video quality presets', async t => {
  const { captureConstraints, videoQualityControl } = await import('../../client/components/electerm-remote/video-quality.ts')
  const track = { applyConstraints: t.mock.fn(async () => {}) }
  const sender = {
    getParameters: () => ({ transactionId: 'id', encodings: [{ active: true }] }),
    setParameters: t.mock.fn(async () => {})
  }
  const reports = []
  const change = videoQualityControl(track, sender, value => reports.push(value))
  for (const invalid of ['constructor', 'other', ['high'], { width: 9999 }, null]) await change(invalid)
  assert.equal(sender.setParameters.mock.callCount(), 0)
  assert.equal(track.applyConstraints.mock.callCount(), 0)
  assert.deepEqual(captureConstraints(), { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } })
  await change('balanced')
  await change('low')
  await change('high')
  assert.deepEqual(reports, ['balanced', 'low', 'high'])
  assert.deepEqual(track.applyConstraints.mock.calls.map(call => call.arguments[0]), [
    { width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 15 } },
    { width: { max: 3840 }, height: { max: 2160 }, frameRate: { max: 30 } }
  ])
  const parameters = sender.setParameters.mock.calls.map(call => call.arguments[0])
  assert.deepEqual(parameters.map(p => p.encodings[0].maxBitrate), [8000000, 2000000, 30000000])
  assert.deepEqual(parameters[2], {
    transactionId: 'id',
    degradationPreference: 'maintain-resolution',
    encodings: [{ active: true, maxBitrate: 30000000, maxFramerate: 30 }]
  })
})

test('Remote coalesces quality changes, reports the last working capture and stops on disconnect', async () => {
  const { videoQualityControl } = await import('../../client/components/electerm-remote/video-quality.ts')
  const heights = []
  const track = {
    async applyConstraints ({ height }) {
      heights.push(height.max)
      if (height.max === 2160) throw new Error('unsupported')
    }
  }
  const sender = { getParameters () { throw new Error('unavailable') } }
  const reports = []
  const change = videoQualityControl(track, sender, value => reports.push(value))
  await Promise.all([change('low'), change('balanced'), change('high')])
  assert.deepEqual(heights, [720, 2160])
  assert.deepEqual(reports, ['low'])
  const last = change('balanced')
  track.readyState = 'ended'
  await last
  assert.deepEqual(reports, ['low'])
})

test('Remote translates known close events and preserves diagnostic text', async t => {
  const { lang } = require('@electerm/electerm-locales').zh_cn
  let notify
  global.window = {
    crypto: { randomUUID: () => 'viewer' },
    api: { onRemoteDesktop: callback => { notify = callback; return () => {} } },
    pre: { runGlobalAsync: async () => {} },
    RTCPeerConnection: class { close () {} },
    translate: key => lang[key]
  }
  t.after(() => { delete global.window })
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.ts')
  for (const [value, expected] of [
    [{ messageKey: 'remoteTimedOut' }, 'Electerm Remote 连接超时。'],
    [{ messageKey: 'remoteAuthenticationFailed' }, '身份验证失败，请检查远程连接密码后重试。'],
    [{ messageKey: 'remotePeerDisconnected' }, '对方电脑已断开连接。'],
    ['connect ECONNREFUSED', 'connect ECONNREFUSED']
  ]) {
    const update = t.mock.fn()
    remotePeer(update)
    notify({ id: 'viewer', type: 'closed', value })
    assert.deepEqual(update.mock.calls[0].arguments, ['closed', expected, false])
  }
})

test('Remote allows ICE to recover during setup but stops immediately once input is active', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let notify, pc
  const store = { remoteSessions: [] }
  global.window = {
    store,
    crypto: { randomUUID: () => 'viewer' },
    api: { onRemoteDesktop: callback => { notify = callback; return () => {} } },
    pre: { runGlobalAsync: async () => {} },
    translate: key => key,
    RTCPeerConnection: class {
      constructor () { pc = this }
      iceGatheringState = 'complete'
      localDescription = { sdp: 'offer' }
      iceConnectionState = 'disconnected'
      sctp = { transport: { state: 'connecting' } }
      addTransceiver () {}
      async setLocalDescription () {}
      async setRemoteDescription () {}
      createDataChannel () { return (this.channel = {}) }
      close () {}
      change (state) {
        this.connectionState = state
        this.onconnectionstatechange()
      }
    }
  }
  t.after(() => { delete global.window })
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.ts')
  const closed = []
  async function start () {
    const peer = remotePeer((step, value) => {
      if (step === 'closed') closed.push(value)
    }, {})
    await peer.connect('127.0.0.1', 7443, 'test password')
    notify({ id: 'viewer', type: 'answer', value: 'answer' })
  }

  await start()
  t.mock.timers.tick(6000)
  pc.change('disconnected')
  t.mock.timers.tick(7000)
  assert.deepEqual(closed, [])
  pc.change('connected')
  pc.channel.onopen()
  t.mock.timers.tick(20000)
  assert.equal(store.remoteSessions.length, 1)
  pc.change('disconnected')
  assert.equal(store.remoteSessions.length, 0)
  assert.deepEqual(closed, ['connectionEnded'])

  await start()
  t.mock.timers.tick(6000)
  pc.change('disconnected')
  t.mock.timers.tick(14000)
  assert.match(closed[1], /ICE disconnected.*DTLS connecting/)

  await start()
  pc.iceConnectionState = 'failed'
  pc.change('failed')
  assert.match(closed[2], /ICE failed/)
})

test('TURN allocation notices only explain failed setup, while speed notices reach a working session', async t => {
  let notify, pc
  const events = []
  global.window = {
    store: { remoteSessions: [] },
    crypto: { randomUUID: () => 'viewer' },
    api: { onRemoteDesktop: callback => { notify = callback; return () => {} } },
    pre: { runGlobalAsync: async () => {} },
    translate: key => key,
    RTCPeerConnection: class {
      constructor () { pc = this }
      addTransceiver () {}
      createDataChannel () { return (this.channel = {}) }
      close () {}
    }
  }
  t.after(() => { delete global.window })
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.ts')
  const event = (type, limit) => notify({ id: 'viewer', type, value: { limit } })
  async function start () {
    const peer = remotePeer((step, value) => events.push([step, value?.limit]), {})
    await peer.connect('relay.test', 443, 'test password', 'ab'.repeat(16))
    return peer
  }

  const connected = await start()
  event('notice', 'allocations')
  pc.channel.onopen()
  event('notice', 'relayCapacity')
  event('notice', 'bandwidth')
  assert.deepEqual(events.splice(0), [['connected', undefined], ['notice', 'bandwidth']])
  connected.close()

  await start()
  event('notice', 'relayCapacity')
  pc.connectionState = 'failed'
  pc.onconnectionstatechange()
  assert.deepEqual(events.splice(0), [['closed', 'relayCapacity']])

  await start()
  event('notice', 'allocations')
  event('closed', 'setup')
  assert.deepEqual(events.splice(0), [['closed', 'allocations']])

  await start()
  event('notice', 'allocations')
  event('closed', 'daily')
  assert.deepEqual(events, [['closed', 'daily']])
})

test('the Remote list counts open channels once and disconnects only the selected session', async t => {
  const store = { remoteSessions: [] }
  const channels = []
  global.window = {
    store,
    crypto: require('node:crypto'),
    api: { onRemoteDesktop: () => () => {} },
    pre: { runGlobalAsync: async () => {} },
    RTCPeerConnection: class {
      iceGatheringState = 'complete'
      localDescription = { sdp: 'offer' }
      addTransceiver () {}
      async setLocalDescription () {}
      createDataChannel () {
        const channel = {}
        channels.push(channel)
        return channel
      }

      close () {}
    }
  }
  t.after(() => { delete global.window })
  const { remotePeer, disconnectSession } = await import('../../client/components/electerm-remote/peer.ts')
  const closed = []
  const peers = Array.from({ length: 3 }, (_, i) => remotePeer((step, value) => {
    if (step === 'closed') closed.push([i, value])
  }, {}, 'tab-' + i))
  await Promise.all(peers.map(peer => peer.connect('127.0.0.1', 7443, 'test password')))
  assert.equal(store.remoteSessions.length, 0)
  channels[0].onopen()
  channels[1].onopen()
  channels[1].onopen()
  peers[2].close()
  channels[2].onopen()
  assert.equal(store.remoteSessions.length, 2)
  const [first, second] = store.remoteSessions
  assert.deepEqual(first, {
    id: first.id, incoming: false, address: '127.0.0.1:7443', tabId: 'tab-0', connectedAt: first.connectedAt
  })
  assert.notEqual(first.id, second.id)
  disconnectSession(first.id, 'Disconnected')
  disconnectSession(first.id, 'Disconnected')
  channels[0].onclose()
  assert.deepEqual(closed, [[0, 'Disconnected']])
  assert.deepEqual(store.remoteSessions, [second])
  channels[1].onclose()
  peers[1].close()
  assert.deepEqual(store.remoteSessions, [])
})

test('the host refreshes printable key labels and stops watching when sharing ends', async t => {
  let notify
  const id = 'host'
  let label = 'z'
  const keyboard = new EventTarget()
  keyboard.getLayoutMap = t.mock.fn(async () => new Map([['KeyY', label]]))
  const labels = []
  global.window = Object.assign(new EventTarget(), {
    et: { isMac: false },
    crypto: { randomUUID: () => id },
    api: { onRemoteDesktop: callback => { notify = callback; return () => {} } },
    pre: {
      runGlobalAsync: async (_, action, id, data) => {
        if (action === 'layout') labels.push(data.KeyY)
      }
    },
    RTCPeerConnection: class {
      iceGatheringState = 'complete'
      localDescription = { sdp: 'answer' }
      addTrack () {}
      async setRemoteDescription () {}
      async setLocalDescription () {}
      close () {}
    }
  })
  const mediaDevices = {
    getDisplayMedia: async () => ({ getVideoTracks: () => [{}], getTracks: () => [] })
  }
  Object.assign(navigator, { keyboard, mediaDevices })
  t.after(() => {
    delete global.window
    delete navigator.keyboard
    delete navigator.mediaDevices
  })
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.ts')
  const peer = remotePeer(() => {})
  t.after(() => peer.close())
  await notify({ id, type: 'authenticated', value: { viewer: '127.0.0.1', sdp: 'offer' } })
  assert.deepEqual(labels, ['z'])
  label = 'y'
  keyboard.dispatchEvent(new Event('layoutchange'))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(labels, ['z', 'y'])
  peer.close()
  keyboard.dispatchEvent(new Event('layoutchange'))
  window.dispatchEvent(new Event('focus'))
  assert.equal(keyboard.getLayoutMap.mock.callCount(), 2)
})

test('a text port remains part of a server address and is never coerced into a LAN destination', async t => {
  const requests = []
  const closes = []
  global.window = {
    store: { remoteSessions: [] },
    crypto: { randomUUID: () => 'viewer' },
    api: { onRemoteDesktop: () => () => {} },
    pre: { runGlobalAsync: async (...args) => requests.push(args) },
    RTCPeerConnection: class {
      addTransceiver () {}
      createDataChannel () { return {} }
      close () {}
    }
  }
  t.after(() => { delete global.window })
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.ts')
  const viewer = () => remotePeer((step, value) => {
    if (step === 'closed') closes.push(value)
  }, {})
  await viewer().connect('127.0.0.1', '7443', 'test')
  assert.match(closes[0], /port between 1 and 65535/)
  const internet = viewer()
  await internet.connect('relay.test', '0443', 'test', 'ab'.repeat(16))
  internet.close()
  const connects = requests.filter(args => args.includes('connect'))
  assert.equal(connects.length, 1)
  assert.equal(connects[0].at(-1).server, 'relay.test:0443')
})
