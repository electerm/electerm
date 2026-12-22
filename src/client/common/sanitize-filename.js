/**
 * Sanitize a filename for cross-platform file transfers.
 *
 * When transferring files between different OS (Linux <-> Windows <-> macOS),
 * filenames may contain characters that are illegal on the destination OS.
 * Windows is the most restrictive common platform, so we use its rules as
 * the baseline for maximum compatibility.
 *
 * Rules applied:
 * - Remove control characters (0x00-0x1F)
 * - Replace reserved characters: < > : " / \ | ? * with _
 * - Strip trailing dots and spaces (Windows restriction: "file.", "file ")
 * - Strip leading spaces only (NOT leading dots — they mean hidden file)
 * - Reject reserved Windows device names: CON, PRN, AUX, NUL, COM1-9, LPT1-9
 * - Limit filename length to 255 bytes (common filesystem limit)
 * - Fallback to 'unnamed' if result is empty
 *
 * Note for callers using this to build a path: the output is guaranteed to
 * contain no path separator (`/` or `\`) and never to be `.` or `..`, because
 * all of those are in ILLEGAL_CHARS or stripped as trailing dots. That is what
 * makes `resolve(dir, sanitizeFilename(name))` stay inside `dir` — and it is
 * load-bearing for path containment (CWE-22), not just cosmetics. Prefer
 * `safeJoin(base, name)` when the name is untrusted: it depends on this
 * property and asserts it.
 */

// Characters illegal on Windows (and problematic on many systems)
// eslint-disable-next-line no-control-regex
const ILLEGAL_CHARS = /[<>:"/\\|?*\x00-\x1f]/g

// Trailing dots and spaces = problematic on Windows (e.g. "file." → "file")
// Leading dots are PRESERVED — they mean "hidden file" on Unix and work on modern Windows
const TRAILING_DOTS_SPACES = /[.\s]+$/g

// Leading spaces only — Windows can't handle filenames starting with space
const LEADING_SPACES = /^\s+/

// Reserved Windows device names (case-insensitive)
const RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i

const MAX_FILENAME_LENGTH = 255

const REPLACEMENT_CHAR = '_'

function utf8ByteLength (str) {
  let bytes = 0
  for (const char of str) {
    const code = char.codePointAt(0)
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

// Cut to at most maxBytes UTF-8 bytes without splitting a code point
function truncateToUtf8Bytes (str, maxBytes) {
  let bytes = 0
  let end = 0
  for (const char of str) {
    const code = char.codePointAt(0)
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    if (bytes + size > maxBytes) break
    bytes += size
    end += char.length
  }
  return str.slice(0, end)
}

export default function sanitizeFilename (name) {
  if (!name || typeof name !== 'string') {
    return 'unnamed'
  }

  let safe = name
    // Replace illegal characters
    .replace(ILLEGAL_CHARS, REPLACEMENT_CHAR)
    // Strip trailing dots and spaces (Windows restriction)
    .replace(TRAILING_DOTS_SPACES, '')
    // Strip leading spaces only (not dots — they mean hidden file)
    .replace(LEADING_SPACES, '')

  // Handle reserved Windows device names by appending underscore
  if (RESERVED_NAMES.test(safe)) {
    safe = safe + REPLACEMENT_CHAR
  }

  // Truncate to max length in UTF-8 bytes (the filesystem limit), not
  // UTF-16 code units: a name of 200 two-byte characters is 404 bytes and
  // would fail with ENAMETOOLONG, and slicing by code units can split a
  // surrogate pair, leaving a lone surrogate in the name.
  if (utf8ByteLength(safe) > MAX_FILENAME_LENGTH) {
    const ext = safe.lastIndexOf('.')
    const extension = ext > 0 ? safe.slice(ext) : ''
    if (extension && utf8ByteLength(extension) < MAX_FILENAME_LENGTH) {
      // Preserve extension when truncating
      safe = truncateToUtf8Bytes(safe.slice(0, ext), MAX_FILENAME_LENGTH - utf8ByteLength(extension)) + extension
    } else {
      safe = truncateToUtf8Bytes(safe, MAX_FILENAME_LENGTH)
    }
    // Truncation can expose a trailing dot or space again
    safe = safe.replace(TRAILING_DOTS_SPACES, '')
  }

  // Fallback for empty result
  if (!safe) {
    return 'unnamed'
  }

  return safe
}
