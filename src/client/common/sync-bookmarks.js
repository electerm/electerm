import { isEqual, omit } from 'lodash-es'
import { credentialTarget, wantsProvider } from './credential-provider-utils.js'
import { fixBookmarks } from './db-fix.js'
import getProxy from './get-proxy.js'
import { redactStartupCredentials } from './redact-startup-credentials.js'
import { resolveSshAuth } from './ssh-auth-fields.js'

const displayFields = [
  'title', 'description', 'color', 'icon', 'category', 'disableRemoteMonitoring',
  'fontFamily', 'fontSize', 'terminalBackground', 'enableTerminalImage', 'displayRaw'
]

function startupContext (bookmark, profiles, config) {
  const resolved = resolveSshAuth(bookmark, profiles)
  const provider = wantsProvider(resolved) ? credentialTarget(resolved) : null
  resolved.proxy = getProxy(bookmark, config)
  if (Array.isArray(bookmark.connectionHoppings)) {
    resolved.connectionHoppings = bookmark.connectionHoppings.map(hop => resolveSshAuth(hop, profiles))
  }
  return { connection: omit(resolved, displayFields), provider }
}

// Compare against the profiles and proxy that the same download will install,
// even when the bookmarks collection is applied first.
export function syncedBookmarkRouteCheck (profiles, downloadedProfiles, config, downloadedConfig) {
  const nextConfig = { ...config, ...downloadedConfig }
  return (local, remote) => isEqual(
    startupContext(local, profiles, config),
    startupContext(remote, downloadedProfiles || profiles, nextConfig)
  )
}

export function restoreSyncedBookmarks (rows, localBookmarks, sameRoute = syncedBookmarkRouteCheck([], null, {})) {
  const byId = new Map(localBookmarks.filter(item => item.id).map(item => [item.id, item]))
  return fixBookmarks(rows).map(remote => {
    if (!remote.host || (remote.type && remote.type !== 'ssh') || !Array.isArray(remote.runScripts)) return remote
    const existing = byId.get(remote.id)
    if (!Array.isArray(existing?.runScripts)) return remote

    // Apply the same import migrations before comparing the redacted snapshot.
    const [local] = fixBookmarks([JSON.parse(JSON.stringify(existing))])
    const redacted = { ...local, runScripts: redactStartupCredentials('runScripts', local.runScripts) }
    if (!sameRoute(redacted, remote)) return remote

    const runScripts = remote.runScripts.map((step, index) => {
      const response = local.runScripts[index]?.response
      return step?.type === 'expect' && step.password === true && typeof response === 'string'
        ? { ...step, response }
        : step
    })
    return { ...remote, runScripts }
  })
}
