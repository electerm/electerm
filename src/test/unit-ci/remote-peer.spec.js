const { test } = require('node:test')
const assert = require('node:assert/strict')

test('the Remote badge counts each open channel once across concurrent sessions', async t => {
  const store = { remoteConnectionCount: 0 }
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
  const { remotePeer } = await import('../../client/components/electerm-remote/peer.js')
  const peers = Array.from({ length: 3 }, () => remotePeer(() => {}, {}))
  await Promise.all(peers.map(peer => peer.connect('127.0.0.1', 7443)))
  assert.equal(store.remoteConnectionCount, 0)
  channels[0].onopen()
  channels[1].onopen()
  channels[1].onopen()
  peers[2].close()
  channels[2].onopen()
  assert.equal(store.remoteConnectionCount, 2)
  peers[0].close()
  channels[0].onclose()
  assert.equal(store.remoteConnectionCount, 1)
  channels[1].onclose()
  peers[1].close()
  assert.equal(store.remoteConnectionCount, 0)
})
