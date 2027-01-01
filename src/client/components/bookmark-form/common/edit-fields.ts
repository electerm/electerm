import type { BookmarkField, BookmarkTab, BookmarkFormValues } from '../../../types/bookmark-form'
import type { DataId } from '../../../common/bookmark-types'
import type { StoredBookmarkGroup } from '../../../store/init-state'
import { defaultBookmarkGroupId } from '../../../common/constants/bookmark.ts'
import { uniq } from 'lodash-es'
import equal from 'fast-deep-equal'
import copy from 'json-deep-copy'

// Composite controls register these fields instead of their layout key.
const controlNames: Partial<Record<BookmarkField['type'], readonly string[]>> = {
  sshAgent: ['useSshAgent', 'sshAgent', 'agentForward', 'agentIdentity'],
  sshAlgorithms: ['kex', 'serverHostKey', 'cipher', 'hmac', 'compress'],
  profileItem: ['profile'],
  sshTunnels: ['sshTunnels'],
  connectionHopping: ['connectionHoppings'],
  quickCommands: ['quickCommands'],
  watchers: ['watchers'],
  execSettings: ['execLinux', 'execLinuxArgs', 'execMac', 'execMacArgs', 'execWindows', 'execWindowsArgs']
}

// Ant only submits mounted fields. Fill in defaults from unvisited controls
// without adding unrelated defaults (e.g. SSH options on a Telnet bookmark).
export function includeDeferredFields (
  tabs: readonly BookmarkTab[],
  all: BookmarkFormValues,
  submitted: BookmarkFormValues
): BookmarkFormValues {
  const values: BookmarkFormValues = { ...submitted }
  for (const { fields } of tabs) {
    for (const field of fields) {
      if (field.showWhen) continue
      for (const name of controlNames[field.type] || [field.name]) {
        if (name !== undefined && Object.hasOwn(all, name) && !Object.hasOwn(values, name)) values[name] = all[name]
      }
    }
  }
  return values
}

export function normalizeBookmark (item: BookmarkFormValues): BookmarkFormValues {
  if (typeof item.host === 'string') item.host = item.host.trim()
  if (item.connectionHoppings?.length) item.hasHopping = true
  return item
}

// A sparse imported row can lack the port, auth type or color shown by the
// form. Compare with what the editor displayed, including those defaults.
export function bookmarkEditFields (
  previous: BookmarkFormValues,
  current: BookmarkFormValues,
  connectionKeys: readonly string[]
): BookmarkFormValues {
  const changed = new Set(Object.keys(current).filter(key =>
    key !== 'id' && !equal(previous[key], current[key])))
  // A real connection edit saves the whole displayed account together.
  if (connectionKeys.some(key => changed.has(key))) {
    for (const key of connectionKeys) changed.add(key)
  }
  return copy(Object.fromEntries([...changed].map(key => [key, current[key]] as const)))
}

// Only replace membership arrays that change. Replacing every array makes
// unrelated tree rows and profile watchers process the same bookmark edit.
export function assignBookmarkGroup (
  groups: StoredBookmarkGroup[],
  bookmarkId: DataId,
  categoryId: DataId | undefined,
  createDefault: () => StoredBookmarkGroup
) {
  const target = groups.findIndex(group => group.id === categoryId)
  const index = target < 0
    ? groups.findIndex(group => group.id === defaultBookmarkGroupId)
    : target

  // A peer may have cleared all folders before the editor opened. Populate
  // the new default before publishing it so observers see the membership.
  const selected = index < 0 ? createDefault() : groups[index]
  const ids = uniq(selected.bookmarkIds)
  const added = !ids.includes(bookmarkId)
  if (added) ids.unshift(bookmarkId)
  if (added || ids.length !== selected.bookmarkIds.length) {
    selected.bookmarkIds = ids
  }
  groups.forEach((group, i) => {
    if (i === index || !group.bookmarkIds.includes(bookmarkId)) return
    group.bookmarkIds = group.bookmarkIds.filter(id => id !== bookmarkId)
  })
  if (index < 0) groups.push(selected)
}
