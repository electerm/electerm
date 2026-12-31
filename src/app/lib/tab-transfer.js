const { randomUUID } = require('node:crypto')

// A destination requests a tab, the source offers a snapshot, then the
// destination claims the session once its terminal is ready. The IPC that
// carries the endpoint is bound to one pair of authorized documents.
function createTabTransfers (getSessions) {
  const pending = new Map()
  const deadline = finish => setTimeout(finish, 15000, false).unref()

  function request (documents, from, to, notify) {
    if (from === to || !documents.isAuthorized(from) || !documents.isAuthorized(to)) return false
    const ticket = randomUUID()
    return new Promise(resolve => {
      const revoke = id => {
        if (id === from || id === to) finish(false)
      }
      function finish (accepted) {
        clearTimeout(move.timer)
        documents.removeListener('revoke', revoke)
        pending.delete(ticket)
        resolve(false)
        move.confirm?.(accepted)
      }
      const move = { from, to, resolve, finish }
      // Start this deadline only after login. A closed renderer, failed
      // import or stale drag must never leave the original terminal paused.
      move.timer = deadline(finish)
      documents.on('revoke', revoke)
      pending.set(ticket, move)
      try {
        notify(ticket)
      } catch {
        finish(false)
      }
    })
  }

  // An existing-window drop can ask the user to save work before moving.
  // The source is still live. Keep revoke listeners but exclude dialog time
  // from the deadline, and never let a dialog suspend a pending claim.
  function setTabMoveConfirming (documents, from, ticket, waiting) {
    const move = pending.get(ticket)
    if (!move || move.from !== from || move.confirm ||
        !documents.isAuthorized(from) || !documents.isAuthorized(move.to)) return false
    if (waiting) {
      if (!move.timer) return false
      clearTimeout(move.timer)
      move.timer = null
    } else {
      if (move.timer) return false
      move.timer = deadline(move.finish)
    }
    return true
  }

  function offerTab (documents, from, ticket, payload) {
    const move = pending.get(ticket)
    if (!move || move.from !== from || move.confirm) return false
    const { tab, snapshot, endpoint } = payload || {}
    if (!move.timer || !tab?.id || !documents.isAuthorized(from) || !documents.isAuthorized(move.to) ||
        (snapshot && (!endpoint?.attachToken || endpoint.pid !== tab.id))) {
      move.finish(false)
      return false
    }
    move.endpoint = snapshot && endpoint
    return new Promise(resolve => {
      move.confirm = resolve
      move.resolve({ ticket, tab, snapshot })
    })
  }

  function claimTab (documents, to, ticket, accept) {
    const move = pending.get(ticket)
    if (!move || move.to !== to || !move.confirm) return false
    const { from, endpoint } = move
    const ok = accept && documents.isAuthorized(from) && documents.isAuthorized(to) &&
      (!endpoint || getSessions()?.transfer(from, to, endpoint))
    move.finish(!!ok)
    return ok && (endpoint || true)
  }

  return { request, setTabMoveConfirming, offerTab, claimTab }
}

module.exports = { createTabTransfers }
