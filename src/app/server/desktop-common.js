const authorization = require('./desktop-authorization')

// A virtual peer on the existing backend control pipe. Prompts and their
// answers are scoped to the window that issued the corresponding request.
function initDesktopCommon (parent, verify, dispatch) {
  const peers = new Map()
  const documentPeers = new Map()

  function send (id, action, data) {
    if (parent.connected) {
      parent.send({ type: 'desktop-common', id, action, data }, () => {})
    }
  }
  function open (id, token, documentId) {
    if (peers.has(id)) return
    try {
      if (!documentId) throw new Error('Desktop document unavailable')
      verify({ query: { token } }, documentId)
    } catch (err) {
      send(id, 'close', err.message)
      return
    }

    const prompts = new Map()
    let closed = false
    const peer = {
      isDesktop: true,
      documentId,
      // Workers survive a common-port interruption. RPC replies still use
      // this peer's s(), even if a replacement port opens before they finish.
      currentSessionPeer: () => documentPeers.get(documentId),
      s: msg => {
        if (!closed) send(id, 'message', msg)
      },
      once: (answerPrompt, promptId) => {
        if (closed) {
          // A connecting SSH worker can ask for a password after its window
          // has already gone. Release the connect attempt immediately.
          answerPrompt({ id: promptId, results: [] })
          return () => {}
        }
        prompts.set(promptId, answerPrompt)
        return () => prompts.delete(promptId)
      },
      message: msg => {
        if (!msg || typeof msg !== 'object') return
        if (msg.action) {
          dispatch(peer, msg)
        } else {
          const callback = prompts.get(msg.id)
          if (callback) {
            prompts.delete(msg.id)
            callback(msg)
          }
        }
      },
      close: () => {
        closed = true
        if (documentPeers.get(documentId) === peer) documentPeers.delete(documentId)
        for (const [id, answerPrompt] of prompts) answerPrompt({ id, results: [] })
        prompts.clear()
        peers.delete(id)
      }
    }
    peers.set(id, peer)
    documentPeers.set(documentId, peer)
    send(id, 'open')
  }
  parent.on('message', msg => {
    if (msg?.type !== 'desktop-common') return
    if (msg.action === 'authorize') authorization.authorize(msg.documentId)
    else if (msg.action === 'revoke') {
      authorization.revoke(msg.documentId)
      for (const peer of peers.values()) {
        if (peer.documentId === msg.documentId) peer.close()
      }
    } else if (msg.action === 'open') open(msg.id, msg.data, msg.documentId)
    else if (msg.action === 'message') peers.get(msg.id)?.message(msg.data)
    else if (msg.action === 'close') peers.get(msg.id)?.close()
  })
  parent.once('disconnect', () => {
    authorization.clear()
    for (const peer of peers.values()) peer.close()
  })
}

module.exports = { initDesktopCommon }
