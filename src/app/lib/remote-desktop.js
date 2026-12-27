const { powerMonitor } = require('electron')
const signaling = require('./remote-signaling')
const platform = require('./remote-platform')
const { setRemoteFocus } = require('./key-bind')

// A viewer tab and a host invitation each own a signaling connection. Only
// one invitation can own the OS input devices and display picker at a time.
const sessions = new Map()
let sharing

function start (documents, documentId, id, hosting, { host, port, sdp }) {
  if (sessions.has(id) || (hosting && sharing)) throw new Error('Electerm Remote is already running.')
  const owner = documents.owner(documentId)
  const robot = hosting && platform.hostInput()
  const link = signaling.createSignaling(host, port, notify)
  const entry = { documentId, link, hosting, robot }
  sessions.set(id, entry)
  if (hosting) sharing = entry

  function stop () {
    entry.stopped = true
    link.close('Sharing stopped.')
  }
  function revoke (revoked) {
    if (revoked === documentId) stop()
  }
  function notify (type, value) {
    if (type === 'closed') {
      sessions.delete(id)
      if (sharing === entry) sharing = null
      documents.removeListener('revoke', revoke)
      unwatch()
      entry.control?.release()
      if (!hosting) setRemoteFocus(owner, id, false)
    }
    if (documents.owner(documentId) === owner && !owner.isDestroyed()) {
      owner.send('remote-desktop', { id, type, value, stopped: entry.stopped })
    }
  }
  documents.on('revoke', revoke)
  const unwatch = platform.watchSession(powerMonitor, stop)
  if (hosting) link.listen().catch(err => link.close(err.message))
  else link.connect(sdp)
}

function dispatch (documents, documentId, action, id, data) {
  if (action === 'addresses') return signaling.addresses()
  // Keep listening preferences local to this installation, out of synced settings.
  if (action === 'preferences') return require('./last-state').get('remoteHost')
  if (action === 'savePreferences') {
    const { host, port, autoStart } = data
    if (!signaling.isLanAddress(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Invalid Electerm Remote address or port.')
    }
    return require('./last-state').set('remoteHost', { host, port, autoStart: autoStart === true })
  }
  if (typeof id !== 'string' || !id || id.length > 64) throw new Error('Invalid remote session.')
  if (action === 'listen' || action === 'connect') {
    return start(documents, documentId, id, action === 'listen', data)
  }
  const entry = sessions.get(id)
  if (!entry || entry.documentId !== documentId) return
  const { link } = entry
  if (action === 'stop') return link.close()
  if (action === 'focus' && !entry.hosting) {
    return setRemoteFocus(documents.owner(documentId), id, data === true)
  }
  if (entry !== sharing) return
  if (action === 'approve' && !entry.control) {
    const offer = link.approve(data)
    if (!offer) return
    const stop = () => {
      entry.stopped = true
      link.close('The display configuration changed.')
    }
    entry.control = platform.prepareControl(documents.owner(documentId), entry.robot, stop)
    return offer
  }
  if (action === 'answer' && entry.control && !entry.active) {
    link.answer(data)
    entry.active = true
  }
  if (action === 'input' && entry.active) entry.control.handle(data)
}

module.exports = { dispatch }
