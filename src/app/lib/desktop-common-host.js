const { randomUUID } = require('node:crypto')

// The backend is a Node fork. Only common RPC envelopes pass through main;
// terminal and file session data have their own connections.
function createDesktopCommonHost (backend, documents) {
  const channels = new Map()
  const authorized = new Set()
  function send (message) {
    if (!backend.connected) return false
    try {
      backend.send({ type: 'desktop-common', ...message }, err => {
        if (err) close(message.id, 'Backend disconnected')
      })
      return true
    } catch {
      close(message.id, 'Backend disconnected')
      return false
    }
  }
  function close (id, reason) {
    const channel = channels.get(id)
    if (!channel) return
    channels.delete(id)
    if (reason) channel.port.postMessage({ action: 'close', error: reason })
    channel.port.close()
    send({ id, action: 'close' })
  }
  function onBackend (msg) {
    if (msg?.type !== 'desktop-common') return
    const channel = channels.get(msg.id)
    if (!channel) return
    if (msg.action === 'close') {
      close(msg.id, msg.data)
    } else {
      channel.port.postMessage({ action: msg.action, data: msg.data })
    }
  }
  function revoke (documentId) {
    authorized.delete(documentId)
    send({ action: 'revoke', documentId })
    for (const [id, channel] of channels) {
      if (channel.documentId === documentId) close(id, 'Document closed')
    }
  }
  documents.on('revoke', revoke)
  backend.on('message', onBackend)
  backend.once('disconnect', () => {
    backend.removeListener('message', onBackend)
    documents.removeListener('revoke', revoke)
    authorized.clear()
    for (const id of channels.keys()) close(id, 'Backend disconnected')
  })

  function open (owner, port, token) {
    const id = randomUUID()
    const documentId = documents.current(owner)
    channels.set(id, { port, documentId })
    port.once('close', () => close(id))
    port.on('message', event => {
      if (channels.has(id)) send({ id, action: 'message', data: event.data })
    })
    port.start()
    if (!send({ id, action: 'open', data: token, documentId })) close(id, 'Backend disconnected')
  }
  function authorize (id) {
    if (!documents.owner(id) || !send({ action: 'authorize', documentId: id })) return false
    authorized.add(id)
    return true
  }
  return { open, authorize, isAuthorized: id => authorized.has(id), documentId: documents.current }
}

module.exports = { createDesktopCommonHost }
