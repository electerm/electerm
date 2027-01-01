import { pick } from 'lodash-es'
import { ftpListTimeSortKey } from '../../common/file-modify-time-sort.ts'
import { fileTypeMap, typeMap } from '../../common/constants/transfer.ts'
import { fileEntryPath } from '../../common/resolve.ts'
import generate from '../../common/uid.ts'
import { getLocalFileInfo, getLocalFileInfoFromStat } from './file-read.js'

export function remoteFiles (items, path) {
  return items.map(item => ({
    ...pick(item, ['name', 'size', 'accessTime', 'modifyTime', 'rawModifyTime', 'mode', 'owner', 'group']),
    modifyTimeSortKey: ftpListTimeSortKey(item.rawModifyTime),
    isDirectory: item.type === fileTypeMap.directory,
    type: typeMap.remote,
    path,
    isSymbol: item.type === fileTypeMap.link,
    id: generate()
  }))
}

// Fetch entries and their stats together where supported. Older web backends
// require separate stat and lstat requests per entry.
export async function readLocalDirectory (path) {
  const entryPath = name => fileEntryPath({ type: typeMap.local, path, name })
  if (window.fs.readdirStatAsync) {
    const list = await window.fs.readdirStatAsync(path)
    return list.map(stat => getLocalFileInfoFromStat(entryPath(stat.name), stat))
  }
  const names = await window.fs.readdirAsync(path)
  const results = await Promise.all(names.map(name => getLocalFileInfo(entryPath(name)).catch(console.log)))
  return results.filter(Boolean)
}

// A refresh must fill the old viewport. A retry also has to pass the point
// where the last read failed. The request owner checks cancellation before
// appending each page and accepts the final cursor before publishing the rows.
export function createListing (state, end, retry) {
  const expand = !!(retry?.expand || (end && !state.remoteServerOrder))
  const previous = expand ? Infinity : retry ? state.remote.length : -1
  const files = []
  let visible = 0
  let anchorSelection
  let anchors

  function append (entries, current, pending, getSelectedFiles) {
    // A keyboard move may start or be canceled while pages are in flight.
    // Keep its original rows mounted even if the viewport is above them.
    const selection = pending?.selection === current.selectedFiles ? pending.selection : undefined
    if (selection !== anchorSelection) {
      anchorSelection = selection
      anchors = selection && new Set(getSelectedFiles().map(file => file.name))
      if (anchors) {
        for (const file of files) anchors.delete(file.name)
      }
    }
    for (const file of entries) {
      files.push(file)
      anchors?.delete(file.name)
      if (current.remoteShowHiddenFile || !file.name.startsWith('.')) visible++
    }
  }

  return {
    expand,
    files,
    append,
    needsMore: () => files.length <= previous || visible < end || !!anchors?.size
  }
}
