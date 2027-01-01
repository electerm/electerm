/**
 * Bookmark import file shapes
 *
 * Three shapes are accepted, because each one is something a user actually ends
 * up with:
 *   - a bare bookmark array, which is what the bookmarks export writes
 *   - `{ bookmarks, bookmarkGroups }`, the shape the full data export embeds
 *   - a single bookmark object, e.g. one entry copied out of an export
 *
 * The single object case matters: it used to fall into the wrapper branch, find
 * no `bookmarks` array and import nothing at all, without telling the user. An
 * unrecognized object now raises instead of silently importing nothing.
 */

import type { UncheckedEndpoint } from '../models/profile'
import type { Identified } from './bookmark-types'
import { normalizeImportIds } from './validate-import-ids.ts'

// Import parsing checks IDs only. Editing one field cannot promote the
// remaining arbitrary JSON properties to trusted connection settings.
type ImportedBookmark = Identified & UncheckedEndpoint

function isPlainObject (value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === '[object Object]'
}

// A local terminal has no remote host, serial path or web URL.
function isBookmark (obj: Record<string, unknown>) {
  return obj.type === 'local' || 'host' in obj || 'path' in obj || 'url' in obj
}

function unsupported () {
  return new Error(
    'Unsupported bookmarks file: expected a bookmark array, ' +
    'a { bookmarks, bookmarkGroups } object, or a single bookmark object'
  )
}

/**
 * Normalize an imported bookmarks file to `{ bookmarks, bookmarkGroups }`.
 *
 * Categories are only ever taken from the file; bookmarks the file leaves
 * uncategorized are collected into `uncategory-bookmarks-<stamp>` by
 * collectUncategorizedBookmarks() once they are in the store.
 */
export default function parseBookmarkImport (content: unknown) {
  let bookmarks: unknown[]
  let bookmarkGroups: unknown[] = []
  if (Array.isArray(content)) {
    bookmarks = content
  } else if (isPlainObject(content) && Array.isArray(content.bookmarks)) {
    bookmarks = content.bookmarks
    if (Array.isArray(content.bookmarkGroups)) bookmarkGroups = content.bookmarkGroups
  } else if (isPlainObject(content) && isBookmark(content)) {
    bookmarks = [content]
  } else {
    throw unsupported()
  }
  return {
    bookmarks: normalizeImportIds(bookmarks, 'bookmarks', { mergeDuplicates: true }) as ImportedBookmark[],
    bookmarkGroups: normalizeImportIds(bookmarkGroups, 'bookmarkGroups', { mergeDuplicates: true })
  }
}
