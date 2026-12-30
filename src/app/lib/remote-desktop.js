const { powerMonitor } = require('electron')
const { DEFAULT_PORTS, parseRemoteServer } = require('../common/parse-quick-connect')
const signaling = require('./remote-signaling')
const trust = require('./remote-trust')
const passwords = require('./remote-password')
const platform = require('./remote-platform')
const { setRemoteFocus } = require('./key-bind')
const { getWindowByWebContents, getWindowState } = require('./window-manager')

// A viewer tab and a host invitation each own a signaling connection. Only
// one invitation can own the OS input devices and display picker at a time.
const sessions = new Map()
let temporaryPasswords = new WeakMap()
let sharing
let savingPassword = false
let pendingRetry

// Other windows only need to know when to refresh. Invitations, passwords,
// WebRTC messages and control stay with the hosting document.
function hostChanged (documents, owner, type = 'hostChanged') {
  for (const other of documents.authorizedOwners()) {
    if (other === owner || other.isDestroyed()) continue
    try {
      other.send('remote-desktop', { type })
    } catch {
      // A reloading document will read the current state after login.
    }
  }
}

async function hostState (documents, documentId) {
  const [preferences, passwordMode] = await Promise.all([
    require('./last-state').get('remoteHost'),
    passwords.passwordMode()
  ])
  const win = getWindowByWebContents(documents.owner(documentId))
  return {
    preferences,
    passwordMode,
    secondary: getWindowState(win)?.secondary,
    otherHostStep: sharing && sharing.documentId !== documentId ? sharing.step : null
  }
}

async function savePreferences (documents, documentId, patch) {
  const state = require('./last-state')
  const owner = documents.owner(documentId)
  const saved = await state.read('remoteHost')
  const { network = 'lan', customServer = '', host = '', port = DEFAULT_PORTS['electerm-remote'], autoStart } = { ...saved, ...patch }
  // A user can select a mode before an interface or custom server is available.
  if (!['lan', 'official', 'custom'].includes(network) ||
    (customServer !== '' && !parseRemoteServer(customServer)) ||
    (host !== '' && !signaling.isLanAddress(host)) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid Electerm Remote address or port.')
  }
  await state.set('remoteHost', { network, customServer, host, port, autoStart: autoStart === true })
  hostChanged(documents, owner)
}

function temporaryPassword (owner, documentId) {
  let entry = temporaryPasswords.get(owner)
  if (entry?.documentId !== documentId) {
    entry = { documentId, password: passwords.createTemporaryPassword() }
    temporaryPasswords.set(owner, entry)
  }
  return entry.password
}

function start (documents, documentId, id, hosting, { host, port, sdp, password, autoStart, server, room, retryOf, remoteFingerprint }) {
  if (sessions.has(id) || (hosting && sharing)) throw new Error('Electerm Remote is already running.')
  if (hosting && savingPassword) throw new Error('Wait for the password change to finish.')
  if (hosting && retryOf) {
    // LAN and reusable Internet links re-register after a viewer leaves.
    // Only the original document and endpoint can continue that listener.
    if (pendingRetry?.id !== retryOf || pendingRetry.documentId !== documentId ||
      pendingRetry.server !== server || pendingRetry.host !== host || pendingRetry.port !== port) {
      throw new Error('Sharing stopped. Start sharing manually.')
    }
  } else if (powerMonitor.getSystemIdleState(1) === 'locked') {
    throw new Error('Unlock the desktop before starting Electerm Remote.')
  }
  if (hosting && autoStart && require('./glob-state').get('remoteLockedAtStartup')) {
    throw new Error('The desktop was locked at startup. Start sharing manually.')
  }
  const owner = documents.owner(documentId)
  const robot = hosting && platform.hostInput()
  const internet = server !== undefined
  const link = internet
    ? require('./remote-internet').createInternet(server, notify, {
      unattended: !!(autoStart || retryOf), expected: hosting ? undefined : remoteFingerprint
    })
    : signaling.createSignaling(host, port, notify)
  const entry = { documentId, link, hosting, robot }
  sessions.set(id, entry)
  if (hosting) {
    pendingRetry?.cancel()
    sharing = entry
    entry.step = 'starting'
    hostChanged(documents, owner)
  }

  function cleanup () {
    if (pendingRetry?.cancel === cleanup) pendingRetry = null
    clearTimeout(entry.retryTimer)
    documents.removeListener('revoke', revoke)
    unwatch()
  }
  function stop () {
    if (pendingRetry?.cancel === cleanup) return cleanup()
    entry.stopped = true
    link.close('Sharing stopped.')
  }
  function revoke (revoked) {
    if (revoked === documentId) stop()
  }
  function notify (type, value, stopped) {
    if (hosting && (type === 'paired' || type === 'listening')) entry.canRetry = true
    if (type === 'authenticated') {
      if (!hosting || sharing !== entry || documents.owner(documentId) !== owner || owner.isDestroyed()) return stop()
      const changed = () => {
        entry.stopped = true
        link.close('The display configuration changed.')
      }
      entry.control = platform.prepareControl(owner, robot, changed)
    }
    if (type === 'closed') {
      sessions.delete(id)
      if (sharing === entry) {
        sharing = null
        hostChanged(documents, owner)
      }
      // A renderer can be suspended between disconnect and re-registration.
      // Release control immediately, but keep observing suspend and navigation
      // until the retry arrives or its short grace period ends.
      if (entry.canRetry && !entry.stopped && !stopped && !value?.limit) {
        pendingRetry = { id, documentId, server, host, port, cancel: cleanup }
        entry.retryTimer = setTimeout(cleanup, 10000)
      } else cleanup()
      entry.control?.release()
      if (!hosting) setRemoteFocus(owner, id, false)
    }
    if (sharing === entry && ['listening', 'invitation', 'authenticated'].includes(type)) {
      entry.step = type === 'authenticated' ? 'connecting' : 'listening'
      hostChanged(documents, owner)
    }
    if (documents.owner(documentId) === owner && !owner.isDestroyed()) {
      owner.send('remote-desktop', { id, type, value, stopped: entry.stopped || stopped })
    }
  }
  documents.on('revoke', revoke)
  const unwatch = platform.watchSession(powerMonitor, stop, { hosting })
  const starting = hosting
    ? passwords.credentials(internet ? passwords.createTemporaryPassword() : temporaryPassword(owner, documentId)).then(link.listen)
    : link.connect(internet ? room : sdp, password)
  starting.catch(err => link.close(err.message))
}

function dispatch (documents, documentId, action, id, data) {
  if (action === 'addresses') return signaling.addresses()
  if (action === 'hostState') return hostState(documents, documentId)
  if (action === 'showHost') {
    if (!sharing) return
    const owner = documents.owner(sharing.documentId)
    const win = getWindowByWebContents(owner)
    if (!win || !documents.isAuthorized(sharing.documentId)) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    owner.send('remote-desktop', { type: 'showHost' })
    return
  }
  if (action === 'trustedServers') return trust.list()
  if (action === 'forgetServer') {
    if ([...sessions.values()].some(session => session.link.server === data.server)) {
      throw new Error('Disconnect from this server before forgetting its key.')
    }
    return trust.change(data.server, data.fingerprint, true).then(() => hostChanged(documents, null, 'serverKeysChanged'))
  }
  if (action === 'staticLink') {
    return passwords.passwordMode().then(mode => mode === 'temporary' ? null : require('./remote-internet').staticLink(data))
  }
  if (action === 'passwordMode') return passwords.passwordMode()
  if (action === 'temporaryPassword') {
    if (sharing && (sharing.control || sharing.documentId !== documentId)) throw new Error('Password hidden while sharing.')
    const owner = documents.owner(documentId)
    return temporaryPassword(owner, documentId).display(data === true)
  }
  if (action === 'setPassword') {
    if (sharing) throw new Error('Stop listening before changing the password.')
    if (savingPassword) throw new Error('Wait for the password change to finish.')
    pendingRetry?.cancel()
    savingPassword = true
    const owner = documents.owner(documentId)
    return passwords.setPassword(data).then(mode => {
      if (mode === 'static') temporaryPasswords = new WeakMap()
      hostChanged(documents, owner)
      return mode
    }).finally(() => { savingPassword = false })
  }
  // Keep listening preferences local to this installation, out of synced settings.
  if (action === 'preferences') return require('./last-state').get('remoteHost')
  if (action === 'savePreferences') {
    if (sharing && sharing.documentId !== documentId) throw new Error('Electerm Remote is running in another window.')
    if (pendingRetry && pendingRetry.documentId !== documentId) pendingRetry.cancel()
    return savePreferences(documents, documentId, data)
  }
  if (typeof id !== 'string' || !id || id.length > 64) throw new Error('Invalid remote session.')
  if (action === 'listen' || action === 'connect') {
    return start(documents, documentId, id, action === 'listen', data)
  }
  // The viewer can be gone while the host still shows Stop listening.
  if (action === 'stop' && !data?.retry && pendingRetry?.id === id && pendingRetry.documentId === documentId) {
    return pendingRetry.cancel()
  }
  const entry = sessions.get(id)
  if (!entry || entry.documentId !== documentId) return
  const { link } = entry
  if (action === 'trustServer' && link.approve) {
    return link.approve(data).then(() => hostChanged(documents, null, 'serverKeysChanged'))
  }
  if (action === 'stop') {
    if (!data?.retry) entry.stopped = true
    return link.close()
  }
  if (action === 'offer' && !entry.hosting) return link.offer?.(data)
  if (action === 'candidate') return link.candidate?.(data)
  if (action === 'active') {
    if (entry === sharing && entry.active) {
      entry.step = 'connected'
      hostChanged(documents, documents.owner(documentId))
    }
    return link.active?.()
  }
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
