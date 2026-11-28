// A virtual peer on the existing backend control pipe. Prompts and their
// answers are scoped to the window that issued the corresponding request.
function initDesktopCommon (parent, verify, dispatch) {
  const peers = new Map()

  function send (id, action, data) {
    if (parent.connected) {
      parent.send({ type: 'desktop-common', id, action, data }, () => {})
    }
  }
  function open (id, token) {
    if (peers.has(id)) return
    try {
      verify({ query: { token } })
    } catch (err) {
      send(id, 'close', err.message)
      return
    }

    const prompts = new Map()
    let closed = false
    const peer = {
      isDesktop: true,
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
        for (const [id, answerPrompt] of prompts) answerPrompt({ id, results: [] })
        prompts.clear()
        peers.delete(id)
      }
    }
    peers.set(id, peer)
    send(id, 'open')
  }
  parent.on('message', msg => {
    if (msg?.type !== 'desktop-common') return
    if (msg.action === 'open') open(msg.id, msg.data)
    else if (msg.action === 'message') peers.get(msg.id)?.message(msg.data)
    else if (msg.action === 'close') peers.get(msg.id)?.close()
  })
  parent.once('disconnect', () => {
    for (const peer of peers.values()) peer.close()
  })
}

module.exports = { initDesktopCommon }
