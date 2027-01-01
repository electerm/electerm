import { compareModifyTimes } from '../../common/file-modify-time-sort.ts'
import type { Identified } from '../../common/bookmark-types'
import type { DirectoryFile } from '../../types/sftp-view'

type SortField = 'name' | 'id' | 'size' | 'modifyTime' | 'accessTime' | 'owner' | 'group' | 'mode' | 'path' | 'ext'
// A draft row only has a name and editing flags until it is created.
type Row = Omit<Partial<DirectoryFile>, 'id'> & Partial<Identified> & { name: string }

function compareEntries (a: Row, b: Row, prop: SortField, direction: number) {
  if (!a.id || !b.id) return Number(!!a.id) - Number(!!b.id)
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  if (prop === 'modifyTime') return direction * compareModifyTimes(a, b)
  const left = a[prop]
  const right = b[prop]
  if (typeof left === 'string' && typeof right === 'string') {
    return direction * left.toLowerCase().localeCompare(right.toLowerCase())
  }
  if (left === undefined || right === undefined) return 0
  const x = left ?? 0
  const y = right ?? 0
  return direction * (x < y ? -1 : x > y ? 1 : 0)
}

// Each pane owns one selector. Listings and view options change independently
// of scroll position, selection, transfer progress and the other pane.
export function createDirectoryView<T extends Row = DirectoryFile> () {
  let previous: { files: T[], showHidden: boolean, keyword: string, prop: SortField | null, direction: string } | undefined
  let result: T[]
  return (files: T[], showHidden: boolean, keyword: string, prop: SortField | null, direction: string) => {
    if (previous && previous.files === files && previous.showHidden === showHidden &&
        previous.keyword === keyword && previous.prop === prop && previous.direction === direction) {
      return result
    }
    const query = keyword.toLowerCase()
    result = files.filter(({ name, isEditing }) =>
      isEditing || ((showHidden || !name.startsWith('.')) && (!query || name.toLowerCase().includes(query)))
    )
    const order = direction === 'desc' ? -1 : 1
    // Keep server order while scrolling a partial directory. Sorting each
    // prefix could insert unseen files above the viewport on every append.
    if (prop) result.sort((a, b) => compareEntries(a, b, prop, order))
    previous = { files, showHidden, keyword, prop, direction }
    return result
  }
}

export function adjacentFile<T extends Identified> (files: T[], selected: ReadonlySet<T['id']>, step: 1 | -1): T | undefined {
  for (let i = step > 0 ? files.length - 1 : 0; i >= 0 && i < files.length; i -= step) {
    if (selected.has(files[i].id)) return files[(i + step + files.length) % files.length]
  }
  return files[0]
}

export function rangeSelection<T extends Identified> (
  list: T[], selected: ReadonlySet<T['id']>, file: T, lastClicked?: Partial<Identified> | null
) {
  let first = list.length
  let last = -1
  let clicked = NaN
  let anchor = NaN
  list.forEach((entry, index) => {
    if (selected.has(entry.id)) {
      first = Math.min(first, index)
      last = index
    }
    if (entry.id === file.id) clicked = index
    if (entry.id === lastClicked?.id) anchor = index
  })
  const start = selected.has(file.id) && anchor <= clicked ? clicked : Math.min(first, clicked)
  const end = selected.has(file.id) && anchor > clicked ? clicked : Math.max(last, clicked)
  return new Set(list.slice(start, end + 1).map<T['id']>(file => file.id))
}
