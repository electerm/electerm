const { powerMonitor } = require('electron')
const { DEFAULT_PORTS, parseRemoteServer } = require('../common/parse-quick-connect')
const signaling = require('./remote-signaling')
const passwords = require('./remote-password')
const platform = require('./remote-platform')
const { setRemoteFocus } = require('./key-bind')

// A viewer tab and a host invitation each own a signaling connection. Only
// one invitation can own the OS input devices and display picker at a time.
const sessions = new Map()
const temporaryPasswords = new WeakMap()
let sharing

function temporaryPassword (owner, documentId) {
  let entry = temporaryPasswords.get(owner)
  if (entry?.documentId !== documentId) {
    entry = { documentId, password: passwords.createTemporaryPassword() }
    temporaryPasswords.set(owner, entry)
  }
  return entry.password
}

function start (documents, documentId, id, hosting, { host, port, sdp, password, autoStart, server, room }) {
  if (sessions.has(id) || (hosting && sharing)) throw new Error('Electerm Remote is already running.')
  // Auto-start can finish loading preferences after the lock event.
  if (powerMonitor.getSystemIdleState(1) === 'locked') throw new Error('Unlock the desktop before starting Electerm Remote.')
  if (hosting && autoStart && require('./glob-state').get('remoteLockedAtStartup')) {
    throw new Error('The desktop was locked at startup. Start sharing manually.')
  }
  const owner = documents.owner(documentId)
  const robot = hosting && platform.hostInput()
  const internet = server !== undefined
  const link = internet
    ? require('./remote-internet').createInternet(server, notify, approve)
    : signaling.createSignaling(host, port, notify)
  const entry = { documentId, link, hosting, robot }
  sessions.set(id, entry)
  if (hosting) sharing = entry

  async function approve (address, seconds) {
    if (entry !== sharing || owner.isDestroyed() || documents.owner(documentId) !== owner) return false
    const { BrowserWindow, dialog } = require('electron')
    const win = BrowserWindow.fromWebContents(owner)
    if (!win) return false
    entry.prompt = new AbortController()
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Electerm Remote',
      message: 'Allow this viewer to see and control your desktop?',
      detail: 'A viewer with your remote password is requesting keyboard and mouse access through ' +
        address + ' for up to ' + seconds + ' seconds. Only allow someone you trust.',
      buttons: ['Decline', 'Allow control'],
      defaultId: 0,
      cancelId: 0,
      signal: entry.prompt.signal
    })
    return response === 1 && entry === sharing && powerMonitor.getSystemIdleState(1) !== 'locked'
  }

  function stop () {
    entry.stopped = true
    link.close('Sharing stopped.')
  }
  function revoke (revoked) {
    if (revoked === documentId) stop()
  }
  function notify (type, value, stopped) {
    if (type === 'authenticated') {
      if (!hosting || sharing !== entry || documents.owner(documentId) !== owner || owner.isDestroyed()) return stop()
      const changed = () => {
        entry.stopped = true
        link.close('The display configuration changed.')
      }
      entry.control = platform.prepareControl(owner, robot, changed)
    }
    if (type === 'closed') {
      entry.prompt?.abort()
      sessions.delete(id)
      if (sharing === entry) sharing = null
      documents.removeListener('revoke', revoke)
      unwatch()
      entry.control?.release()
      if (!hosting) setRemoteFocus(owner, id, false)
    }
    if (documents.owner(documentId) === owner && !owner.isDestroyed()) {
      owner.send('remote-desktop', { id, type, value, stopped: entry.stopped || stopped })
    }
  }
  documents.on('revoke', revoke)
  const unwatch = platform.watchSession(powerMonitor, stop)
  const starting = hosting
    ? passwords.credentials(internet ? passwords.createTemporaryPassword() : temporaryPassword(owner, documentId)).then(link.listen)
    : link.connect(internet ? room : sdp, password)
  starting.catch(err => link.close(err.message))
}

function dispatch (documents, documentId, action, id, data) {
  if (action === 'addresses') return signaling.addresses()
  if (action === 'staticLink') {
    return passwords.passwordMode().then(mode => mode === 'temporary' ? null : require('./remote-internet').staticLink(data))
  }
  if (action === 'passwordMode') return passwords.passwordMode()
  if (action === 'temporaryPassword') {
    if (sharing?.control) throw new Error('Password hidden while sharing.')
    const owner = documents.owner(documentId)
    return temporaryPassword(owner, documentId).display(data === true)
  }
  if (action === 'setPassword') {
    if (sharing) throw new Error('Stop listening before changing the password.')
    const owner = documents.owner(documentId)
    return passwords.setPassword(data).then(mode => {
      if (mode === 'static') temporaryPasswords.delete(owner)
      return mode
    })
  }
  // Keep listening preferences local to this installation, out of synced settings.
  if (action === 'preferences') return require('./last-state').get('remoteHost')
  if (action === 'savePreferences') {
    const { network = 'lan', customServer = '', host = '', port = DEFAULT_PORTS['electerm-remote'], autoStart } = data
    // A user can select a mode before an interface or custom server is available.
    if (!['lan', 'official', 'custom'].includes(network) ||
      (customServer !== '' && !parseRemoteServer(customServer)) ||
      (host !== '' && !signaling.isLanAddress(host)) || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Invalid Electerm Remote address or port.')
    }
    return require('./last-state').set('remoteHost', { network, customServer, host, port, autoStart: autoStart === true })
  }
  if (typeof id !== 'string' || !id || id.length > 64) throw new Error('Invalid remote session.')
  if (action === 'listen' || action === 'connect') {
    return start(documents, documentId, id, action === 'listen', data)
  }
  const entry = sessions.get(id)
  if (!entry || entry.documentId !== documentId) return
  const { link } = entry
  if (action === 'stop') return link.close()
  if (action === 'offer' && !entry.hosting) return link.offer?.(data)
  if (action === 'candidate') return link.candidate?.(data)
  if (action === 'active') return link.active?.()
  if (action === 'focus' && !entry.hosting) {
    return setRemoteFocus(documents.owner(documentId), id, data === true)
  }
  if (entry !== sharing) return
  if (action === 'layout' && entry.control) entry.layout = data
  if (action === 'answer' && entry.control && !entry.active) {
    link.answer(data)
    entry.active = true
  }
  if (action === 'input' && entry.active) entry.control.handle(data, entry.layout)
}

module.exports = { dispatch }
