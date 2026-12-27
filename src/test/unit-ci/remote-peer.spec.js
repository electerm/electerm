const { test } = require('node:test')
const assert = require('node:assert/strict')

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
