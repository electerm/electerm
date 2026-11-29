const { EventEmitter } = require('node:events')

// Only the main process can grant a document access on the backend control pipe.
const authorized = new Set()
const authorization = new EventEmitter()
authorization.authorize = id => authorized.add(id)
authorization.isAuthorized = id => authorized.has(id)
authorization.revoke = id => {
  if (authorized.delete(id)) authorization.emit('revoke', id)
}
authorization.clear = () => {
  for (const id of authorized) authorization.revoke(id)
}

module.exports = authorization
