import { isEqual, omit } from 'lodash-es'
import { fixBookmarks } from './db-fix.js'
import { redactStartupCredentials } from './redact-startup-credentials.js'

const displayFields = ['title', 'color', 'icon', 'category']

// Plaintext sync omits Expect credentials. Restore them only when the local
// bookmark still describes the same connection and the same startup steps.
export function restoreSyncedBookmarks (rows, localBookmarks) {
  const byId = new Map(localBookmarks.filter(item => item.id).map(item => [item.id, item]))
  return fixBookmarks(rows).map(remote => {
    const existing = byId.get(remote.id)
    if (!existing) return remote

    // Apply the same legacy migrations to both records without mutating the
    // live bookmark. This also makes repeated downloads of an old snapshot safe.
    const [local] = fixBookmarks([JSON.parse(JSON.stringify(existing))])
    const context = omit(local, displayFields)
    const redacted = JSON.parse(JSON.stringify(context, redactStartupCredentials))
    if (!isEqual(redacted, omit(remote, displayFields))) return remote
    return { ...remote, ...context }
  })
}
