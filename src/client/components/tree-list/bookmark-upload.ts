/**
 * bookmark import/upload logic
 */

import { importBookmarksById } from '../../common/import-bookmarks-by-id.ts'
import copy from 'json-deep-copy'
import { uniq } from 'lodash-es'
import { action as manateAction, type writeEmitter } from '@electerm/manate'
import type { Identified } from '../../common/bookmark-types'
import type { BookmarkId, StoredBookmarkGroup, StoreState } from '../../store/init-state'
import type { SelectedFile } from '../common/upload'
import { fixBookmarks } from '../../common/db-fix'
import { runImportTask } from '../../common/import-task'
import { collectUncategorizedBookmarks } from '../../common/bookmark-uncategorized'
import parseBookmarkImport from '../../common/parse-bookmark-import'

const action: typeof writeEmitter.action = manateAction
const e = window.translate

// Widgets provide JSON directly, without a selected file name.
type BookmarkFile = SelectedFile | { fileContent: string }
type GroupInput = Identified & Partial<StoredBookmarkGroup>

function ensureMembership (group: GroupInput): asserts group is StoredBookmarkGroup {
  group.bookmarkIds ||= []
}

// Merge category memberships while retaining titles the user already assigned.
function mergeGroups (byId: Map<BookmarkId, StoredBookmarkGroup>, groups: Iterable<GroupInput>) {
  for (const group of groups) {
    const previous = byId.get(group.id)
    if (!previous) {
      ensureMembership(group)
      byId.set(group.id, group)
      continue
    }
    byId.set(group.id, {
      ...previous,
      title: previous.title || group.title,
      bookmarkIds: uniq([...(previous.bookmarkIds || []), ...(group.bookmarkIds || [])]),
      bookmarkGroupIds: uniq([...(previous.bookmarkGroupIds || []), ...(group.bookmarkGroupIds || [])])
    })
  }
}

export const bookmarkUpload = action(async (file: BookmarkFile, { overwrite = false }: { overwrite?: boolean } = {}) => {
  const { store } = window

  // a bare array (the bookmarks export), a `{ bookmarks, bookmarkGroups }`
  // object (the full data export), or a single bookmark object; only the
  // wrapper carries categories, and the sweep at the end of the import puts
  // every category-less bookmark in `uncategory-bookmarks-<stamp>`
  let parsed
  try {
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile?.(file.filePath)
    if (txt === undefined) throw new Error(e('error'))
    parsed = parseBookmarkImport(JSON.parse(txt))
  } catch (err) {
    // a file that is not bookmarks at all used to import nothing and say
    // nothing; report it instead of leaving the user wondering
    store.onError(err)
    return { ok: false, error: err }
  }
  // Only IDs are validated during import. Preserve the other JSON fields.
  const imported: typeof parsed.bookmarks = []
  const importedGroups = new Map<BookmarkId, StoredBookmarkGroup>()
  const task = await runImportTask({
    title: e('import'),
    batch: 200,
    steps: [
      {
        label: e('bookmarks'),
        items: parsed.bookmarks,
        process: chunk => imported.push(...fixBookmarks(chunk))
      },
      {
        label: e('bookmarkCategory'),
        items: parsed.bookmarkGroups,
        process: chunk => mergeGroups(importedGroups, chunk)
      },
      {
        label: e('bookmarks'),
        run: () => {
          // Other windows and MCP can edit bookmarks between batches. Apply
          // the prepared import to the current collections in one action.
          const bookmarks = importBookmarksById(store.bookmarks, imported, overwrite)
          const current: StoreState['bookmarkGroups'] = copy(store.bookmarkGroups)
          const byId = new Map<BookmarkId, StoredBookmarkGroup>()
          for (const group of current) {
            if (typeof group !== 'string') byId.set(group.id, group)
          }
          mergeGroups(byId, importedGroups.values())
          const bookmarkGroups = [...byId.values()]
          collectUncategorizedBookmarks(bookmarks, bookmarkGroups)
          store.fixBookmarkGroups({ bookmarks, bookmarkGroups })
          const watcher = window.watchbookmarks
          if (watcher && overwrite) watcher.overwriteIds = new Set(imported.map(item => item.id))
          try {
            action(() => {
              // The existing store accepts ID-checked legacy data. Keep its
              // trust assumption here, after all processing of unchecked fields.
              store.setItems('bookmarks', bookmarks as StoreState['bookmarks'])
              store.setItems('bookmarkGroups', bookmarkGroups)
            })()
          } finally {
            if (watcher) delete watcher.overwriteIds
          }
        }
      }
    ]
  })

  // callers that show the outcome (a widget offering bookmarks) need to know
  // whether anything was imported: a cancelled task and "another import is
  // already running" both end here without an exception
  return {
    ok: !task.cancelled && !task.error,
    cancelled: !!task.cancelled,
    error: task.error || null
  }
})

export async function beforeBookmarkUpload (file: SelectedFile): Promise<false> {
  await bookmarkUpload(file)
  // antd Upload takes `false` as "do not send the file anywhere"; the import
  // itself already ran above
  return false
}
