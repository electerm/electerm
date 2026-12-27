const { test } = require('node:test')
const assert = require('node:assert/strict')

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
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.js')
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
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.js')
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
  const { remotePeer, disconnectSession } = await import('../../client/components/electerm-remote/peer.js')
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
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.js')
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
