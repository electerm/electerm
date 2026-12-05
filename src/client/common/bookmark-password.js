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
  function canSave (item) {
    return item && !item.password && !item.isMFA && !usesSshProfile(item) &&
      (!item.type || ['ssh', 'remote'].includes(item.type)) &&
      sameAccount(item, opts) && sameRoute(item, opts, store)
  }

  function currentBookmark () {
    const bookmark = getSourceBookmark(opts, { bookmarks: store.bookmarks })
    if (canSave(bookmark)) return bookmark
  }

  const source = currentBookmark()
  if (!opts.host || opts.shareFrom || opts.password || opts.isMFA || opts.interactiveValues ||
      opts.authType === 'profiles' || !source) return open()

  const id = nanoid()
  const answers = new Map()
  requests.set(id, { title: source.title || source.host, username: source.username, answers })
  opts.bookmarkPasswordRequest = id
  try {
    const session = await open()
    const answer = answers.get(session?.acceptedPasswordPrompt)
    if (answer) {
      const bookmark = currentBookmark()
      if (bookmark && (!bookmark.username || bookmark.username === answer.username)) {
        store.editItem(bookmark.id, answer, 'bookmarks')
        // Reload and duplicate start from the open tab's settings.
        const tab = store.tabs.find(t => t.id === opts.tabId)
        if (tab?.from === 'bookmarks' && tab.srcId === bookmark.id && canSave(tab)) {
          store.updateTab(tab.id, answer)
        }
      }
    }
    return session
  } finally {
    requests.delete(id)
    answers.clear()
  }
}
