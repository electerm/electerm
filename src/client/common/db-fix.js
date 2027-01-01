// make old data imported compatible
import { upgradeSshBookmark } from './ssh-auth-fields.js'
import { buildProxyString } from './build-proxy.ts'
import { buildSshTunnels } from './build-ssh-tunnel.ts'
import { buildRunScripts } from './build-run-scripts.ts'

export function fixBookmarks (arr) {
  return arr.map(bookmark => {
    if (typeof bookmark.proxy !== 'string') {
      bookmark.proxy = buildProxyString(bookmark.proxy || {})
    }
    if (bookmark.sshTunnel) {
      bookmark.sshTunnels = buildSshTunnels(bookmark.sshTunnel)
      delete bookmark.sshTunnel
      delete bookmark.sshTunnelRemotePort
      delete bookmark.sshTunnelLocalPort
    }
    if (bookmark.loginScript) {
      bookmark.runScripts = buildRunScripts(bookmark)
      delete bookmark.loginScript
      delete bookmark.loginScriptDelay
    }
    return upgradeSshBookmark(bookmark)
  })
}
