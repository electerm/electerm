import { isEqual, omit } from 'lodash-es'
import { credentialTarget, wantsProvider } from './credential-provider-utils.js'
import { fixBookmarks } from './db-fix.js'
import getProxy from './get-proxy.js'
import { redactStartupCredentials } from './redact-startup-credentials.js'
import { resolveSshAuth, usesSshProfile } from './ssh-auth-fields.js'

const displayFields = [
  'title', 'description', 'color', 'icon', 'category',
  'fontFamily', 'fontSize', 'terminalBackground', 'enableTerminalImage', 'displayRaw'
]

// The same profile ID can now resolve to another login or signing identity.
// Multiple records with one ID are ambiguous when the sync order changes.
function sshProfileIdentities (profiles) {
  const byId = new Map()
  for (const profile of profiles) {
    const id = profile.id
    const identity = byId.has(id) ? null : resolveSshAuth({ profile: id, authType: 'profiles' }, [profile])
    byId.set(id, identity)
  }
  return byId
}

// Snapshot the routes before applying any selected collection. A profile or
// global proxy imported in the same download can reroute an unchanged bookmark.
export function syncedBookmarkRouteCheck (profiles, downloadedProfiles, config, downloadedConfig) {
  const before = sshProfileIdentities(profiles)
  const after = downloadedProfiles ? sshProfileIdentities(downloadedProfiles) : before
  const nextConfig = { ...config, ...downloadedConfig }

  function unchanged (node, isHop = false) {
    if (!node || typeof node !== 'object') return true
    if (node.host && !isHop && getProxy(node, config) !== getProxy(node, nextConfig)) return false
    if (node.profile && usesSshProfile(node) && (!before.get(node.profile) || !isEqual(before.get(node.profile), after.get(node.profile)))) return false
    return Object.entries(node).every(([key, value]) => {
      if (key === 'connectionHoppings' && Array.isArray(value)) return value.every(hop => unchanged(hop, true))
      return unchanged(value)
    })
  }
  // A title selects a provider entry only if the resolved SSH login still
  // needs the provider. A profile may supply (or remove) the password.
  function providerTarget (bookmark, availableProfiles) {
    const resolved = resolveSshAuth(bookmark, availableProfiles)
    return wantsProvider(resolved) ? credentialTarget(resolved) : null
  }
  return (local, remote) => unchanged(remote) && isEqual(
    providerTarget(local, profiles),
    providerTarget(remote, downloadedProfiles || profiles)
  )
}

// Plaintext sync omits Expect credentials. Restore them only when the local
// bookmark still describes the same connection and the same startup steps.
export function restoreSyncedBookmarks (rows, localBookmarks, sameRoute = syncedBookmarkRouteCheck([], null, {})) {
  const byId = new Map(localBookmarks.filter(item => item.id).map(item => [item.id, item]))
  return fixBookmarks(rows).map(remote => {
    const existing = byId.get(remote.id)
    if (!existing) return remote

    // Apply the same legacy migrations to both records without mutating the
    // live bookmark. This also makes repeated downloads of an old snapshot safe.
    const [local] = fixBookmarks([JSON.parse(JSON.stringify(existing))])
    if (!sameRoute(local, remote)) return remote
    const context = omit(local, displayFields)
    const redacted = JSON.parse(JSON.stringify(context, redactStartupCredentials))
    if (!isEqual(redacted, omit(remote, displayFields))) return remote
    return { ...remote, ...context }
  })
}
