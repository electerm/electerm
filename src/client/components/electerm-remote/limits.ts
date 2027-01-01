import { createElement } from 'react'
import type { RemoteLimit } from '../../types/remote-desktop'

export function serverLink () {
  return createElement('a', {
    href: 'https://github.com/electerm/electerm-remote-server',
    target: '_blank',
    rel: 'noreferrer'
  }, window.translate('remoteDeployServer'))
}

export function limitNotice ({ limit, amount }: RemoteLimit) {
  const n = (unit: string) => amount ? ' (' + amount + unit + ')' : ''
  const labels: Record<string, string> = {
    daily: 'Daily server traffic limit' + n(' GB') + ' reached. Resets at 00:00 UTC.',
    expired: 'Session time limit' + n(' s') + ' reached. Ask the host to start sharing again.',
    sessions: 'Concurrent session limit' + n('') + ' reached.',
    waiting: 'Waiting invitation limit' + n('') + ' reached.',
    connections: 'Server connection limit reached.',
    ipConnections: 'IP connection limit' + n('') + ' reached.',
    rate: 'Connection rate limit' + n('/min') + ' reached. Try again later.',
    invitation: 'Invitation expired' + n(' s') + '. Start sharing again.',
    setup: 'Connection setup timed out' + n(' s') + '.',
    hello: 'Initial connection timed out.',
    timeout: 'Invitation or connection timed out.',
    bytes: 'Signaling data limit' + n(' KiB') + ' reached.',
    frames: 'Signaling frame limit' + n('') + ' reached.',
    buffer: 'Signaling buffer limit' + n(' KiB') + ' reached.',
    size: 'Signaling message too large.',
    limit: 'Signaling limit reached.',
    bandwidth: 'The TURN relay limited traffic on this connection' + n(' Mbps') + '. If video stutters, lower the quality.',
    allocations: 'Connection failed. TURN rejected a relay request because its allocation quota was reached.',
    relayCapacity: 'Connection failed. TURN had no capacity for the requested relay route.',
    meter: 'Daily traffic metering is unavailable. Try again later.'
  }
  return createElement('span', null, labels[limit], ' ', serverLink())
}
