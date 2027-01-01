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
const RESERVED_NAMES = /^(?:CON|PRN|AUX|NUL|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i
const CONSOLE_NAMES = /^CON(?:IN|OUT)\$$/i

const MAX_FILENAME_LENGTH = 255

const REPLACEMENT_CHAR = '_'

const encoder = new TextEncoder()
const buffer = new Uint8Array(MAX_FILENAME_LENGTH)

interface FilenameParts {
  name: string
  base: string
  ext: string
}

// Reserve space for the tag without re-sanitizing the destination name.
// A leading or trailing dot by itself does not delimit an extension.
export function tagFilename ({ name, base, ext }: FilenameParts, tag: string) {
  const room = buffer.subarray(encoder.encode(tag).length)
  if (base && ext) {
    const extension = '.' + ext
    const size = encoder.encodeInto(extension, room)
    if (size.read === extension.length) {
      const stem = encoder.encodeInto(base, room.subarray(size.written))
      if (stem.read) return base.slice(0, stem.read) + tag + extension
    }
  }
  // If the extension leaves no room for a stem, shorten the name as a whole.
  const { read } = encoder.encodeInto(name, room)
  return name.slice(0, read) + tag
}

// encodeInto reports how many UTF-16 units fit without splitting a code point.
function truncate (name: string) {
  const { read } = encoder.encodeInto(name, buffer)
  if (read === name.length) return name
  const dot = name.lastIndexOf('.')
  if (dot > 0) {
    const extension = name.slice(dot)
    const size = encoder.encodeInto(extension, buffer)
    if (size.read === extension.length && size.written < buffer.length) {
      const stem = encoder.encodeInto(name.slice(0, dot), buffer.subarray(size.written))
      return name.slice(0, stem.read) + extension
    }
  }
  return name.slice(0, read).replace(TRAILING_DOTS_SPACES, '')
}

export default function sanitizeFilename (name: unknown) {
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

  // Truncation can reveal a device name. Escape the stem even with an
  // extension (CON.txt is reserved), keeping the result within the budget.
  safe = truncate(safe)
  if (RESERVED_NAMES.test(safe) || CONSOLE_NAMES.test(safe)) {
    // Prefix names with extensions so shortening the stem cannot remove
    // the escape. Keep the established CON_ spelling for bare devices.
    safe = safe.includes('.') ? truncate('_' + safe) : safe + '_'
  }

  // Fallback for empty result
  if (!safe) {
    return 'unnamed'
  }

  return safe
}
