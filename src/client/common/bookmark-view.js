import { getItemJSON, setItemJSON } from './safe-local-storage.js'

const key = 'electerm-bookmark-view-v1'
export const viewEvent = 'electerm-bookmark-view-change'

export function readBookmarkView () {
  const value = getItemJSON(key, {})
  return {
    favorites: Array.isArray(value?.favorites) ? value.favorites : [],
    recent: Array.isArray(value?.recent) ? value.recent : [],
    compact: !!value?.compact
  }
}

export function updateBookmarkView (changes) {
  const value = { ...readBookmarkView(), ...changes }
  setItemJSON(key, value)
  window.dispatchEvent(new CustomEvent(viewEvent, { detail: value }))
}

export function rememberBookmark (id) {
  const { recent } = readBookmarkView()
  updateBookmarkView({ recent: [id, ...recent.filter(i => i !== id)].slice(0, 100) })
}
