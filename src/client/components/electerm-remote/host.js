import { remotePeer } from './peer.js'
import { remotePort } from './lan.js'
import { maskIPv4 } from '../../common/is-ip.js'
import message from '../common/message'

// The listener belongs to the desktop window. Navigating away from its
// settings must not stop the listener or an active session.
let peer
let saving = Promise.resolve()
let savedAutoStart = false

export function savePreferences (preferences) {
  const state = window.store.remoteHost
  const { host, port, autoStart } = preferences
  state.preferences = { host, port, autoStart }
  saving = saving.then(async () => {
    try {
      await window.pre.runGlobalAsync('remoteDesktop', 'savePreferences', null, { host, port, autoStart })
      savedAutoStart = autoStart
    } catch (err) {
      // Never show the startup switch as off if disabling it failed.
      if (state.preferences.autoStart === autoStart) state.preferences.autoStart = savedAutoStart
      message.error(err.message)
    }
  })
}

export function startHost () {
  if (peer || window.store.remoteHost.savingPassword) return
  const state = window.store.remoteHost
  const { host, port } = state.preferences
  Object.assign(state, { step: 'starting', error: '', viewer: '' })
  peer = remotePeer((type, value, stopped) => {
    if (type === 'listening') state.passwordMode = value
    if (type === 'connecting') state.viewer = value
    if (type === 'closed') {
      peer = null
      // A consumed invitation cannot be reused. Keep listening with a new
      // one unless startup failed or the host stopped (including lock).
      if (!stopped && state.step !== 'starting') {
        if (state.step === 'connecting') message.error(window.store.config.hideIP ? maskIPv4(value) : value)
        return startHost()
      }
      state.error = value
      state.step = stopped ? 'idle' : 'error'
      return
    }
    state.step = type
  })
  peer.listen(host, port)
}

export function stopHost () {
  peer?.close()
  peer = null
  Object.assign(window.store.remoteHost, { step: 'idle', error: '', viewer: '' })
}

export async function setPassword (password, allowTemporary) {
  const state = window.store.remoteHost
  if (peer || state.savingPassword) return
  state.savingPassword = true
  try {
    state.passwordMode = await window.pre.runGlobalAsync('remoteDesktop', 'setPassword', null, { password, allowTemporary })
    return true
  } catch (err) {
    message.error(err.message)
  } finally {
    state.savingPassword = false
  }
}

export function initHost () {
  const state = window.store.remoteHost
  let disposed = false
  Promise.all([
    window.pre.runGlobalAsync('remoteDesktop', 'preferences'),
    window.pre.runGlobalAsync('remoteDesktop', 'passwordMode')
  ]).then(([saved, passwordMode]) => {
    if (disposed) return
    state.passwordMode = passwordMode
    state.preferences = saved || { host: '', port: remotePort, autoStart: false }
    savedAutoStart = saved?.autoStart === true
    if (savedAutoStart) startHost()
  }).catch(err => {
    if (disposed) return
    state.error = err.message
    state.step = 'error'
  })
  return () => {
    disposed = true
    stopHost()
  }
}
