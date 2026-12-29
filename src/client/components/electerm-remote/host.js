import { limitNotice } from './limits.js'
import { remotePeer } from './peer.js'
import { remotePort } from './lan.js'
import { maskIPv4 } from '../../common/is-ip.js'
import message from '../common/message'

// The listener belongs to the desktop window. Navigating away from its
// settings must not stop the listener or an active session.
let peer, retry
let saving = Promise.resolve()
let savedAutoStart = false

export function savePreferences (preferences) {
  const state = window.store.remoteHost
  const { host, port, autoStart } = preferences
  state.preferences = { host, port, autoStart }
  const request = saving.then(async () => {
    try {
      await window.pre.runGlobalAsync('remoteDesktop', 'savePreferences', null, { host, port, autoStart })
      savedAutoStart = autoStart
    } catch (err) {
      // A newer queued write may carry the same switch value.
      if (saving === request) state.preferences.autoStart = savedAutoStart
      message.error(err.message)
    }
  })
  saving = request
  return request
}

export function startHost (autoStart = false) {
  if (peer || window.store.remoteHost.savingPassword) return
  const state = window.store.remoteHost
  clearTimeout(retry)
  let reusablePaired = false
  const { host, port } = state.preferences
  const internet = !autoStart && state.network && state.network !== 'lan'
  Object.assign(state, { step: 'starting', error: '', invitation: null })
  peer = remotePeer((type, value, stopped) => {
    if (type === 'notice') return message.warning(limitNotice(value), 12)
    if (type === 'paired') {
      reusablePaired = true
      return
    }
    if (type === 'invitation') {
      state.passwordMode = value.mode
      state.invitation = value
      state.step = 'listening'
      return
    }
    if (type === 'listening') state.passwordMode = value
    if (internet && type === 'connecting') state.invitation = null
    if (type === 'closed') {
      peer = null
      state.invitation = null
      // A consumed invitation cannot be reused. Keep listening with a new
      // one unless startup failed or the host stopped (including lock).
      if (!internet && !stopped && state.step !== 'starting') {
        if (state.step === 'connecting') message.error(window.store.config.hideIP ? maskIPv4(value) : value)
        return startHost()
      }
      // Wait for the broker to release the previous pair. Never retry an
      // idle timeout, quota, explicit stop, lock or failed registration.
      if (reusablePaired && !stopped && !value?.limit) {
        state.step = 'starting'
        retry = setTimeout(() => startHost(), 1000)
        return
      }
      if (value?.limit) message.warning(limitNotice(value), 12)
      state.error = value
      state.step = stopped || (internet && state.step === 'connected' && !value?.limit) ? 'idle' : 'error'
      return
    }
    state.step = type
  })
  if (internet) peer.invite(state.network === 'official' ? 'official' : state.customServer.trim())
  else peer.listen(host, port, autoStart)
}

export function stopHost () {
  clearTimeout(retry)
  peer?.close()
  peer = null
  Object.assign(window.store.remoteHost, { step: 'idle', error: '', invitation: null })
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
    if (savedAutoStart) startHost(true)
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
