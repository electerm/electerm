import { nanoid } from 'nanoid'
import { usesSshProfile } from './ssh-auth-fields.js'
import getProxy from './get-proxy.js'
import getSourceBookmark from './get-source-bookmark.js'

// Only checked answers are held, for the lifetime of this create-session call.
// The SSH worker returns the ID of the prompt that authenticated the account.
const requests = new Map()

export function getBookmarkPasswordRequest (id) {
  return requests.get(id)
}

function sameAccount (a, b) {
  return a.host === b.host && Number(a.port || 22) === Number(b.port || 22) &&
    (a.username || '') === (b.username || '')
}

// Private hostnames can resolve to different machines behind different proxies
// or jump hosts. Recheck the route along with the account before writing.
function sameRoute (item, opts, store) {
  if (getProxy(item, store.config) !== opts.proxy) return false
  const hops = item.connectionHoppings || []
  const connected = opts.connectionHoppings || []
  if (hops.length !== connected.length) return false
  if (!hops.length) return !!opts.proxy || (item.proxyCommand || '') === (opts.proxyCommand || '')
  return !!item.hasHopping === !!opts.hasHopping &&
    hops.every((hop, i) => sameAccount(store.applyProfile(hop), connected[i]))
}

export async function openBookmarkSession (opts, store, open) {
  delete opts.bookmarkPasswordRequest
  function eligible (item, answer) {
    if (!item || item.isMFA || usesSshProfile(item) || (item.type && !['ssh', 'remote'].includes(item.type))) return false
    const alreadySaved = answer && item.username === answer.username && item.password === answer.password
    if (item.password && !alreadySaved) return false
    if (answer && opts.username && opts.username !== answer.username) return false
    return sameAccount(item, alreadySaved ? { ...opts, username: answer.username } : opts) && sameRoute(item, opts, store)
  }

  const source = getSourceBookmark(opts, { bookmarks: store.bookmarks })
  if (!opts.host || opts.shareFrom || opts.password || opts.isMFA || opts.interactiveValues ||
      opts.authType === 'profiles' || !eligible(source)) return open()

  const id = nanoid()
  const answers = new Map()
  requests.set(id, { title: source.title || source.host, username: source.username, answers })
  opts.bookmarkPasswordRequest = id
  try {
    const session = await open()
    const answer = answers.get(session?.acceptedPasswordPrompt)
    const bookmark = getSourceBookmark(opts, { bookmarks: store.bookmarks })
    if (answer && eligible(bookmark, answer)) {
      if (bookmark.passwordEncrypted) delete bookmark.passwordEncrypted
      store.editItem(bookmark.id, answer, 'bookmarks')
      const tab = store.tabs.find(t => t.id === opts.tabId)
      if (tab?.from === 'bookmarks' && tab.srcId === bookmark.id && eligible(tab, answer)) {
        store.updateTab(tab.id, answer)
      }
    }
    return session
  } finally {
    requests.delete(id)
    answers.clear()
  }
}
