/**
 * Filename allowlist for ZMODEM/TRZSZ receives started by an MCP caller.
 *
 * The caller names the files it asked for, but the remote peer puts the
 * actual names on the wire (ZFILE / recvFiles). Both sides are normalized with
 * sanitizeFilename so a wire name only matches the approved name it will be
 * written under, and each approved name can only be consumed once: a peer
 * cannot rename one approved file into a startup dotfile, or add extra files
 * to a batch.
 */

const sanitizeFilename = require('./sanitize-filename')

/**
 * @param {unknown} names basenames the caller approved, or undefined for
 *   transfers that were not started through MCP (no restriction)
 * @returns {Map<string, number> | null}
 */
function createApprovedNames (names) {
  if (!Array.isArray(names)) return null
  const remaining = new Map()
  for (const name of names) {
    if (typeof name !== 'string' || !name) continue
    const safe = sanitizeFilename(name)
    remaining.set(safe, (remaining.get(safe) || 0) + 1)
  }
  return remaining
}

/**
 * @param {Map<string, number> | null} remaining
 * @param {string} name wire filename
 * @returns {boolean} true when this name was approved and not used up yet
 */
function consumeApprovedName (remaining, name) {
  if (!remaining) return true
  const safe = sanitizeFilename(name)
  const count = remaining.get(safe) || 0
  if (!count) return false
  if (count === 1) remaining.delete(safe)
  else remaining.set(safe, count - 1)
  return true
}

module.exports = { createApprovedNames, consumeApprovedName }
