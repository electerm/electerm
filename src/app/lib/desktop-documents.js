const { randomUUID } = require('node:crypto')

// A reload can reuse both the WebContents and the renderer process. did-navigate
// is a committed main-frame document navigation. Hash/history changes use a
// different event and keep the document's channels and workers.
function createDesktopDocuments (backend) {
  const documents = {}
  const byOwner = new Map()
  const live = new Set()
  const authorized = new Set()
  function send (action, documentId) {
    if (!backend.connected) return false
    try {
      backend.send({ type: 'desktop-authorization', action, documentId }, () => {})
      return true
    } catch {
      return false
    }
  }
  documents.isAuthorized = id => authorized.has(id)
  documents.authorize = id => {
    if (!live.has(id) || !send('authorize', id)) return false
    authorized.add(id)
    return true
  }
  documents.current = owner => {
    if (byOwner.has(owner)) return byOwner.get(owner).id
    const id = randomUUID()
    const revoke = () => {
      byOwner.delete(owner)
      live.delete(id)
      owner.removeListener('did-navigate', revoke)
      owner.removeListener('render-process-gone', revoke)
      owner.removeListener('destroyed', revoke)
      if (authorized.delete(id)) send('revoke', id)
    }
    byOwner.set(owner, { id, revoke })
    live.add(id)
    owner.once('did-navigate', revoke)
    owner.once('render-process-gone', revoke)
    owner.once('destroyed', revoke)
    return id
  }
  documents.close = () => {
    for (const { revoke } of byOwner.values()) revoke()
  }
  return documents
}

module.exports = { createDesktopDocuments }
