// make old data imported compatible
import { upgradeSshBookmark, type LegacySshBookmark, type UpgradedSshBookmark } from './ssh-auth-fields.ts'
import { buildProxyString } from './build-proxy.ts'
import { buildSshTunnels } from './build-ssh-tunnel.ts'
import { buildRunScripts } from './build-run-scripts.ts'
import type { Without } from '../models/overlay'

type LegacyTunnel = Parameters<typeof buildSshTunnels>[0]
type LegacyFields = Parameters<typeof buildRunScripts>[0] & {
  proxy?: string | Parameters<typeof buildProxyString>[0] | null
  sshTunnel?: string | LegacyTunnel | null
  sshTunnelRemotePort?: number | string | null
  sshTunnelLocalPort?: number | string | null
}

type Supplied<T, K> = K extends keyof T ? T[K] : never
type FixedBookmark<T extends LegacySshBookmark> = Without<UpgradedSshBookmark<T>, keyof LegacyFields | 'sshTunnels' | 'runScripts'> & {
  proxy: string
  sshTunnels?: ReturnType<typeof buildSshTunnels> | Supplied<T, 'sshTunnels'>
  runScripts?: ReturnType<typeof buildRunScripts> | Supplied<T, 'runScripts'>
}

export function fixBookmarks<T extends LegacySshBookmark & LegacyFields> (arr: readonly T[]) {
  return arr.map((bookmark: LegacySshBookmark & LegacyFields) => {
    if (typeof bookmark.proxy !== 'string') {
      bookmark.proxy = buildProxyString(bookmark.proxy || {})
    }
    if (bookmark.sshTunnel) {
      // A bare legacy tunnel name has none of the optional object fields.
      bookmark.sshTunnels = buildSshTunnels(bookmark.sshTunnel as LegacyTunnel)
      delete bookmark.sshTunnel
      delete bookmark.sshTunnelRemotePort
      delete bookmark.sshTunnelLocalPort
    }
    if (bookmark.loginScript) {
      bookmark.runScripts = buildRunScripts(bookmark)
      delete bookmark.loginScript
      delete bookmark.loginScriptDelay
    }
    return upgradeSshBookmark(bookmark) as FixedBookmark<T>
  })
}
