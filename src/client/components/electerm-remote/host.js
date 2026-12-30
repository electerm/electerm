import { limitNotice } from './limits.js'
import { remotePeer } from './peer.js'
import { remotePort } from './lan.js'
import { parseRemoteServer } from '../../common/parse-quick-connect.js'
import { maskIPv4 } from '../../common/is-ip.js'
import message from '../common/message'

// The listener belongs to the desktop window. Navigating away from its
// settings must not stop the listener or an active session.
let peer, retry
let saving = Promise.resolve()
let lastSaved = {}

function customAddress (value) {
  const address = typeof value === 'string' ? value.trim() : ''
  return parseRemoteServer(address) ? address : ''
}

export function internetServer (network, customServer) {
  if (network === 'official') return 'official'
  return network === 'custom' ? customAddress(customServer) : ''
}

export function savePreferences (preferences) {
  const state = window.store.remoteHost
  state.preferences = preferences
  // Keep incomplete input in the editor only. Never restart on a previous
  // address after the user has cleared or replaced it.
  const saved = { ...preferences, customServer: customAddress(preferences.customServer) }
  const request = saving.then(async () => {
    try {
      // An edit in another window may still be on its way here. Only write
      // the fields the user changed, including any previously failed save.
      const patch = Object.fromEntries(Object.entries(saved).filter(([key, value]) => value !== lastSaved[key]))
      if (Object.keys(patch).length) await window.pre.runGlobalAsync('remoteDesktop', 'savePreferences', null, patch)
      lastSaved = saved
    } catch (err) {
      // A newer queued write may carry the same switch value.
      if (saving === request) state.preferences.autoStart = lastSaved.autoStart === true
      message.error(err.message)
    }
  })
  saving = request
  return request
}

export function startHost (autoStart = false, retryOf) {
  const state = window.store.remoteHost
  if (peer || state.savingPassword || state.otherWindow) return
  clearTimeout(retry?.timer)
  retry = null
  let reusablePaired = false
  // A save from another window may arrive just after Start. Keep the
  // listener and its retries on the endpoint the user actually started.
  const preferences = retryOf ? state.listeningPreferences : state.preferences
  const { host, port, network = 'lan', customServer } = preferences
  const internet = network !== 'lan'
  const server = internetServer(network, customServer)
  if (internet ? !server : !host) return
  state.listeningPreferences = { host, port, network, customServer }
  Object.assign(state, { step: 'starting', error: '', invitation: null, verification: null })
  peer = remotePeer((type, value, stopped) => {
    if (type === 'verifyServer') {
      state.verification = value
      return
    }
    if (type === 'notice') return message.warning(limitNotice(value), 12)
    if (type === 'paired') {
      reusablePaired = true
      return
    }
    if (type === 'invitation') {
      state.passwordMode = value.mode
      state.verification = null
      state.invitation = value
      state.step = 'listening'
      return
    }
    if (type === 'listening') state.passwordMode = value
    if (internet && type === 'connecting') state.invitation = null
    if (type === 'closed') {
      state.verification = null
      const previous = peer.id
      peer = null
      state.invitation = null
      // A consumed invitation cannot be reused. Keep listening with a new
      // one unless startup failed or the host stopped.
      if (!internet && !stopped && state.step !== 'starting') {
        if (state.step === 'connecting') message.error(window.store.config.hideIP ? maskIPv4(value) : value)
        return startHost(false, previous)
      }
      // Wait for the broker to release the previous pair. Never retry an
      // idle timeout, quota, explicit stop, suspend or failed registration.
      if (reusablePaired && !stopped && !value?.limit) {
        state.step = 'starting'
        retry = { id: previous, timer: setTimeout(() => startHost(false, previous), 1000) }
        return
      }
      if (value?.limit) message.warning(limitNotice(value), 12)
      state.listeningPreferences = null
      state.error = value
      state.step = stopped || (internet && state.step === 'connected' && !value?.limit) ? 'idle' : 'error'
      return
    }
    state.step = type
  })
  const options = internet ? { server, autoStart } : { host, port, autoStart }
  if (retryOf) options.retryOf = retryOf
  peer.listen(options)
}

export function trustHostServer (fingerprint) {
  window.store.remoteHost.verification = null
  peer?.trust(fingerprint)
}

export function stopHost () {
  if (retry) {
    clearTimeout(retry.timer)
    window.pre.runGlobalAsync('remoteDesktop', 'stop', retry.id).catch(() => {})
    retry = null
  }
  peer?.close()
  peer = null
  Object.assign(window.store.remoteHost, { step: 'idle', error: '', invitation: null, verification: null, listeningPreferences: null })
}

export async function setPassword (password, allowTemporary) {
  const state = window.store.remoteHost
  if (peer || state.savingPassword || state.otherWindow) return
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
  let initial = true
  let revision = 0
  async function refresh () {
    const request = ++revision
    const pending = saving
    try {
      await pending
      const { preferences: saved, passwordMode, secondary, otherHostStep } =
        await window.pre.runGlobalAsync('remoteDesktop', 'hostState')
      if (disposed || request !== revision) return
      if (pending !== saving) return refresh()
      const startup = initial && secondary === false
      initial = false
      // A refresh can predate the current listener. Only a takeover should
      // interrupt it here. The desktop also checks ownership on every retry.
      if (otherHostStep && (peer || retry)) stopHost()
      state.passwordMode = passwordMode
      const preferences = { network: 'lan', customServer: '', host: '', port: remotePort, autoStart: false, ...saved }
      // An incomplete server address only exists in this editor. A change
      // to an unrelated preference must not clear it while the user types.
      const draft = state.preferences?.customServer
      const keepDraft = !otherHostStep && preferences.network === 'custom' && lastSaved.network === 'custom' &&
        draft && !customAddress(draft) && preferences.customServer === lastSaved.customServer
      lastSaved = preferences
      state.preferences = keepDraft ? { ...preferences, customServer: draft } : preferences
      if (peer || retry) return
      state.otherWindow = !!otherHostStep
      state.step = otherHostStep || 'idle'
      state.error = ''
      if (startup && saved?.autoStart === true && !otherHostStep) startHost(true)
    } catch (err) {
      if (disposed || request !== revision) return
      initial = false
      state.error = err.message
      state.step = 'error'
    }
  }
  const unsubscribe = window.api.onRemoteDesktop(({ type }) => {
    if (type === 'serverKeysChanged') state.trustRevision++
    if (type === 'hostChanged') refresh()
    if (type === 'showHost') window.store.openRemoteHost(false)
  })
  refresh()
  return () => {
    disposed = true
    unsubscribe()
    stopHost()
    lastSaved = {}
  }
}
