import type { BookmarkField, BookmarkTab, BookmarkFormValues } from '../../../types/bookmark-form'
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

// Retain the public helper here without pulling the form definitions into the sidebar.
export { assignBookmarkGroup } from '../../../common/find-bookmark-group-id.ts'
