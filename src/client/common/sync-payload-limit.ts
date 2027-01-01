/**
 * Upload size limit for the electerm-cloud sync API.
 *
 * Match X-Sync-Max-KB so the client can reject oversized uploads locally.
 * Only the server knows the final item size after compression and encryption.
 */

export const maxSyncPayloadKb = 2048

export const maxSyncPayload = maxSyncPayloadKb * 1024

// Warn this close to the cap, while the sync still succeeds, so the user is
// not surprised by the refusal later.
export const syncWarnRatio = 0.8

/**
 * Byte length of the JSON body electerm-sync is about to PUT.
 *
 * Not `String.length`: bookmark titles, hostnames and passwords are routinely
 * non-ASCII and the wire is UTF-8, so a character count can understate a
 * Chinese bookmark set by 3x.
 */
export function payloadSize (obj: unknown) {
  return new TextEncoder().encode(JSON.stringify(obj)).length
}

export function checkSyncPayloadSize (obj: unknown) {
  const bytes = payloadSize(obj)
  const kb = Math.ceil(bytes / 1024)
  const level: 'over' | 'warn' | 'ok' = bytes > maxSyncPayload
    ? 'over'
    : bytes > maxSyncPayload * syncWarnRatio ? 'warn' : 'ok'
  return { bytes, kb, level }
}

export function tooLargeMessage (kb: number) {
  return `Sync data too large: ${kb}KB, max ${maxSyncPayloadKb}KB. ` +
    'Try syncing fewer data types, or delete unused bookmarks.'
}

export function nearLimitMessage (kb: number) {
  return `The sync upload uses ${kb}KB of the ${maxSyncPayloadKb}KB limit.`
}

export function storageLimitMessage ({ kb, maxKb }: { kb: number, maxKb: number }) {
  return `Sync succeeded. Stored data uses ${kb}KB of the ${maxKb}KB limit. Consider syncing fewer data types.`
}
