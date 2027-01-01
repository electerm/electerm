import type { RemoteDesktopEvent } from '../types/platform'
import type { HostPreferences, PasswordOptions, RemoteDesktopReplies, RemotePeer, TrustedServer } from '../types/remote-desktop'

// The desktop dispatcher selects its reply by action, inside a single IPC command.
function request<Action extends keyof RemoteDesktopReplies> (action: Action, ...args: unknown[]) {
  return window.pre.runGlobalAsync('remoteDesktop', action, ...args) as Promise<RemoteDesktopReplies[Action]>
}

export function onRemoteDesktop (listener: (event: RemoteDesktopEvent) => void) {
  return window.api!.onRemoteDesktop!(listener)
}

export const hostState = () => request('hostState')
export const showHost = () => request('showHost')
export const addresses = () => request('addresses')
export const trustedServers = () => request('trustedServers')

// Host commands with data have no peer ID.
export const savePreferences = (patch: Partial<HostPreferences>) => request('savePreferences', null, patch)
export const staticLink = (server: string) => request('staticLink', null, server)
export const temporaryPassword = (rotate: boolean) => request('temporaryPassword', null, rotate)
export const setPassword = (options: PasswordOptions) => request('setPassword', null, options)
export const forgetServer = (server: TrustedServer) => request('forgetServer', null, server)
export const cancelRetry = (id: string) => request('stop', id)

// IDs are unique to one connection attempt, even after a retry.
export function peer (id: string): RemotePeer {
  const send = <Action extends keyof RemotePeer> (action: Action, data?: Parameters<RemotePeer[Action]>[0]) => request(action, id, data)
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
