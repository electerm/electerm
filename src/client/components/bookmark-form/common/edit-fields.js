import equal from 'fast-deep-equal'
import copy from 'json-deep-copy'

export function normalizeBookmark (item) {
  if (typeof item.host === 'string') item.host = item.host.trim()
  if (item.connectionHoppings?.length) item.hasHopping = true
  return item
}

// A sparse imported row can lack the port, auth type or color shown by the
// form. Compare with what the editor displayed, including those defaults.
export function bookmarkEditFields (previous, current, connectionKeys) {
  const changed = new Set(Object.keys(current).filter(key =>
    key !== 'id' && !equal(previous[key], current[key])))
  // A real connection edit saves the whole displayed account together.
  if (connectionKeys.some(key => changed.has(key))) {
    for (const key of connectionKeys) changed.add(key)
  }
  return copy(Object.fromEntries([...changed].map(key => [key, current[key]])))
}
