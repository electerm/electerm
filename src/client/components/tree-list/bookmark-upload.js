/**
 * bookmark import/upload logic
 */

import { importBookmarksById } from '../../common/import-bookmarks-by-id.js'
import copy from 'json-deep-copy'
import { uniq } from 'lodash-es'
import { action } from 'manate'
import { fixBookmarks } from '../../common/db-fix'
import { runImportTask } from '../../common/import-task'
import { collectUncategorizedBookmarks } from '../../common/bookmark-uncategorized'
import parseBookmarkImport from '../../common/parse-bookmark-import'

const e = window.translate

// Merge category memberships while retaining titles the user already assigned.
function mergeGroups (byId, groups) {
  for (const group of groups) {
    const previous = byId.get(group.id)
    if (!previous) {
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

export const bookmarkUpload = action(async (file, { overwrite = false } = {}) => {
  const { store } = window

  // a bare array (the bookmarks export), a `{ bookmarks, bookmarkGroups }`
  // object (the full data export), or a single bookmark object; only the
  // wrapper carries categories, and the sweep at the end of the import puts
  // every category-less bookmark in `uncategory-bookmarks-<stamp>`
  let parsed
  try {
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile(file.filePath)
    parsed = parseBookmarkImport(JSON.parse(txt))
  } catch (err) {
    // a file that is not bookmarks at all used to import nothing and say
    // nothing; report it instead of leaving the user wondering
    store.onError(err)
    return { ok: false, error: err }
  }
  const imported = []
  const importedGroups = new Map()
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
          const byId = new Map(copy(store.bookmarkGroups).map(group => [group.id, group]))
          mergeGroups(byId, importedGroups.values())
          const bookmarkGroups = [...byId.values()]
          collectUncategorizedBookmarks(bookmarks, bookmarkGroups)
          store.fixBookmarkGroups({ bookmarks, bookmarkGroups })
          const watcher = window.watchbookmarks
          if (watcher && overwrite) watcher.overwriteIds = new Set(imported.map(item => item.id))
          try {
            action(() => {
              store.setItems('bookmarks', bookmarks)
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

export async function beforeBookmarkUpload (file) {
  await bookmarkUpload(file)
  // antd Upload takes `false` as "do not send the file anywhere"; the import
  // itself already ran above
  return false
}
