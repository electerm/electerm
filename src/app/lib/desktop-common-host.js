const { randomUUID } = require('node:crypto')

// The backend is a Node fork. Only common RPC envelopes pass through main;
// terminal and file session data have their own connections.
function createDesktopCommonHost (backend) {
  const channels = new Map()
  function send (id, action, data) {
    if (!backend.connected) return close(id, 'Backend disconnected')
    try {
      backend.send({ type: 'desktop-common', id, action, data }, err => {
        if (err) close(id, 'Backend disconnected')
      })
    } catch {
      close(id, 'Backend disconnected')
    }
  }
  function close (id, reason) {
    const port = channels.get(id)
    if (!port) return
    channels.delete(id)
    if (reason) port.postMessage({ action: 'close', error: reason })
    port.close()
    if (backend.connected) send(id, 'close')
  }
  function onBackend (msg) {
    if (msg?.type !== 'desktop-common') return
    const port = channels.get(msg.id)
    if (!port) return
    if (msg.action === 'close') {
      close(msg.id, msg.data)
    } else {
      port.postMessage({ action: msg.action, data: msg.data })
    }
  }
  backend.on('message', onBackend)
  backend.once('disconnect', () => {
    backend.removeListener('message', onBackend)
    for (const id of channels.keys()) close(id, 'Backend disconnected')
  })

  return (port, token) => {
    // Each port is delivered by a trusted main frame. The id is main-owned
    // so another frame cannot select this connection or answer its prompts.
    const id = randomUUID()
    channels.set(id, port)
    port.once('close', () => close(id))
    port.on('message', event => send(id, 'message', event.data))
    port.start()
    send(id, 'open', token)
  }
}

module.exports = { createDesktopCommonHost }
