import { nanoid } from 'nanoid'
import { usesSshProfile } from './ssh-auth-fields.js'
import getSourceBookmark from './get-source-bookmark.js'

// Only checked answers are held, for the lifetime of this create-session call.
// The SSH worker returns the ID of the prompt that authenticated the account.
const requests = new Map()

export function getBookmarkPasswordRequest (id) {
  return requests.get(id)
}

export async function openBookmarkSession (opts, store, open) {
  delete opts.bookmarkPasswordRequest
  function currentBookmark () {
    const bookmark = getSourceBookmark(opts, { bookmarks: store.bookmarks })
    if (!bookmark || bookmark.password || bookmark.isMFA || usesSshProfile(bookmark)) return
    if (bookmark.type && !['ssh', 'remote'].includes(bookmark.type)) return
    if (bookmark.host === opts.host && Number(bookmark.port || 22) === Number(opts.port || 22) &&
        (bookmark.username || '') === (opts.username || '')) return bookmark
  }

  const source = currentBookmark()
  if (!opts.host || opts.shareFrom || opts.password || opts.isMFA || opts.interactiveValues ||
      opts.authType === 'profiles' || !source) return open()

  const id = nanoid()
  const answers = new Map()
  requests.set(id, { title: source.title || source.host, answers })
  opts.bookmarkPasswordRequest = id
  try {
    const session = await open()
    const password = answers.get(session?.acceptedPasswordPrompt)
    if (password) {
      const bookmark = currentBookmark()
      if (bookmark) store.editItem(bookmark.id, { password }, 'bookmarks')
    }
    return session
  } finally {
    requests.delete(id)
    answers.clear()
  }
}
