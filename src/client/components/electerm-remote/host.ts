import { limitNotice } from './limits.ts'
import { remotePeer } from './peer.ts'
import { remotePort } from './lan.ts'
import { parseRemoteServer } from '../../common/parse-quick-connect.ts'
import { maskIPv4 } from '../../common/is-ip.ts'
import { errorText } from '../../common/error-text.ts'
import * as remoteDesktop from '../../services/remote-desktop.ts'
import type { HostPreferences, ListenOptions, PasswordOptions } from '../../types/remote-desktop'
import message from '../common/message'

// The listener belongs to the desktop window. Navigating away from its
// settings must not stop the listener or an active session.
let peer: ReturnType<typeof remotePeer> | null = null
let retry: { id: string, timer: ReturnType<typeof setTimeout> } | null = null
let saving = Promise.resolve()
let lastSaved: Partial<HostPreferences> = {}

function customAddress (value: unknown) {
  const address = typeof value === 'string' ? value.trim() : ''
  return parseRemoteServer(address) ? address : ''
}

export function internetServer (network: HostPreferences['network'], customServer: string) {
  if (network === 'official') return 'official'
  return network === 'custom' ? customAddress(customServer) : ''
}

export function savePreferences (preferences: HostPreferences) {
  const state = window.store.remoteHost
  state.preferences = preferences
  // Keep incomplete input in the editor only. Never restart on a previous
  // address after the user has cleared or replaced it.
  const saved = { ...preferences, customServer: customAddress(preferences.customServer) }
  const request = saving.then(async () => {
    try {
      // An edit in another window may still be on its way here. Only write
      // the fields the user changed, including any previously failed save.
      const patch = Object.fromEntries(Object.entries(saved).filter(([key, value]) => value !== lastSaved[key as keyof HostPreferences]))
      if (Object.keys(patch).length) await remoteDesktop.savePreferences(patch)
      lastSaved = saved
    } catch (err) {
      // A newer queued write may carry the same switch value.
      if (saving === request && state.preferences) state.preferences.autoStart = lastSaved.autoStart === true
      message.error(errorText(err))
    }
  })
  saving = request
  return request
}

export function startHost (autoStart = false, retryOf?: string) {
  const state = window.store.remoteHost
  if (peer || state.savingPassword || state.otherWindow) return
  clearTimeout(retry?.timer)
  retry = null
  let reusablePaired = false
  // A save from another window may arrive just after Start. Keep the
  // listener and its retries on the endpoint the user actually started.
  const preferences = retryOf ? state.listeningPreferences : state.preferences
  if (!preferences) return
  const { host, port, network = 'lan', customServer } = preferences
  const internet = network !== 'lan'
  const server = internetServer(network, customServer)
  if (internet ? !server : !host) return
  state.listeningPreferences = { host, port, network, customServer }
  Object.assign(state, { step: 'starting', error: '', invitation: null, verification: null })
  peer = remotePeer((...[type, value, stopped]) => {
    if (type === 'verifyServer') {
      state.verification = value
      return
    }
    if (type === 'notice') return message.warning(limitNotice(value), 12)
    if (type === 'quality') return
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
      if (!peer) return
      state.verification = null
      const previous = peer.id
      peer = null
      state.invitation = null
      const limited = typeof value !== 'string'
      // A consumed invitation cannot be reused. Keep listening with a new
      // one unless startup failed or the host stopped.
      if (!internet && !stopped && state.step !== 'starting') {
        if (state.step === 'connecting' && !limited) message.error(window.store.config.hideIP ? maskIPv4(value) : value)
        return startHost(false, previous)
      }
      // Wait for the broker to release the previous pair. Never retry an
      // idle timeout, quota, explicit stop, suspend or failed registration.
      if (reusablePaired && !stopped && !limited) {
        state.step = 'starting'
        retry = { id: previous, timer: setTimeout(() => startHost(false, previous), 1000) }
        return
      }
      if (limited) message.warning(limitNotice(value), 12)
      state.listeningPreferences = null
      state.error = value
      state.step = stopped || (internet && state.step === 'connected' && !limited) ? 'idle' : 'error'
      return
    }
    state.step = type
  })
  const options: ListenOptions = internet ? { server, autoStart } : { host, port, autoStart }
  if (retryOf) options.retryOf = retryOf
  peer.listen(options)
}

export function trustHostServer (fingerprint: string) {
  window.store.remoteHost.verification = null
  peer?.trust(fingerprint)
}

export function stopHost () {
  if (retry) {
    clearTimeout(retry.timer)
    remoteDesktop.cancelRetry(retry.id).catch(() => {})
    retry = null
  }
  peer?.close()
  peer = null
  Object.assign(window.store.remoteHost, { step: 'idle', error: '', invitation: null, verification: null, listeningPreferences: null })
}

export async function setPassword (password: PasswordOptions['password'], allowTemporary: boolean) {
  const state = window.store.remoteHost
  if (peer || state.savingPassword || state.otherWindow) return
  state.savingPassword = true
  try {
    state.passwordMode = await remoteDesktop.setPassword({ password, allowTemporary })
    return true
  } catch (err) {
    message.error(errorText(err))
    return undefined
  } finally {
    state.savingPassword = false
  }
}

export function initHost () {
  const state = window.store.remoteHost
  let disposed = false
  let initial = true
  let revision = 0
  async function refresh (): Promise<void> {
    const request = ++revision
    const pending = saving
    try {
      await pending
      const { preferences: saved, passwordMode, secondary, otherHostStep } = await remoteDesktop.hostState()
      if (disposed || request !== revision) return
      if (pending !== saving) return refresh()
      const startup = initial && secondary === false
      initial = false
      // A refresh can predate the current listener. Only a takeover should
      // interrupt it here. The desktop also checks ownership on every retry.
      if (otherHostStep && (peer || retry)) stopHost()
      state.passwordMode = passwordMode
      const preferences: HostPreferences = { network: 'lan', customServer: '', host: '', port: remotePort, autoStart: false, ...saved }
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
      state.error = errorText(err)
      state.step = 'error'
    }
  }
  const unsubscribe = remoteDesktop.onRemoteDesktop(({ type }) => {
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
