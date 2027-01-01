function request (action, ...args) {
  return window.pre.runGlobalAsync('remoteDesktop', action, ...args)
}

/**
 * @param {(event: { type: string, id?: string, value?: any, stopped?: boolean }) => void} listener
 * @returns {() => void} Unsubscribe this listener.
 */
export function onRemoteDesktop (listener) {
  return window.api.onRemoteDesktop(listener)
}

export const hostState = () => request('hostState')
export const showHost = () => request('showHost')
export const addresses = () => request('addresses')
export const trustedServers = () => request('trustedServers')

// Host commands with data have no peer ID.
export const savePreferences = patch => request('savePreferences', null, patch)
export const staticLink = server => request('staticLink', null, server)
export const temporaryPassword = rotate => request('temporaryPassword', null, rotate)
/** @param {{ password?: string, allowTemporary: boolean }} options */
export const setPassword = options => request('setPassword', null, options)
/** @param {{ server: string, fingerprint: string }} server */
export const forgetServer = server => request('forgetServer', null, server)
export const cancelRetry = id => request('stop', id)

/** @param {string} id Unique to one connection attempt, even after a retry. */
export function peer (id) {
  const send = (action, data) => request(action, id, data)
  return {
    listen: options => send('listen', options),
    connect: options => send('connect', options),
    trustServer: fingerprint => send('trustServer', fingerprint),
    offer: sdp => send('offer', sdp),
    answer: sdp => send('answer', sdp),
    candidate: value => send('candidate', value),
    input: message => send('input', message),
    layout: keys => send('layout', keys),
    focus: active => send('focus', active),
    active: () => send('active'),
    stop: options => send('stop', options)
  }
}
