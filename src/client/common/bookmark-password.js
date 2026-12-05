import { isEqual } from 'lodash-es'
import deepCopy from 'json-deep-copy'
import { toItems } from './init-data.js'
import { nanoid } from 'nanoid'
import { usesSshProfile } from './ssh-auth-fields.js'
import getProxy from './get-proxy.js'
import getSourceBookmark from './get-source-bookmark.js'

// Only checked answers are held, for the lifetime of this create-session call.
// The SSH worker returns the ID of the prompt that authenticated the account.
const requests = new Map()
const persisted = new Map()

// The watcher still updates its snapshot, bookmark index and sync metadata.
// Skip the write for the exact row already committed by saveAcceptedPassword.
export function bookmarksToWrite (updated) {
  const writes = updated.filter(item => !isEqual(persisted.get(item.id), item))
  persisted.clear()
  return writes
}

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

async function saveAcceptedPassword (source, answer, eligible, store, opts) {
  const current = () => getSourceBookmark(opts, { bookmarks: store.bookmarks })
  if (!eligible(current(), answer)) return
  const query = { _id: source.id }
  const db = (...args) => window.pre.runGlobalAsync('dbAction', 'bookmarks', ...args)
  // A second login or an editor in another window may win the first write.
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await db('findOne', query)
    if (!row) return
    const [stored] = toItems([row])
    if (!eligible(stored, answer) || !eligible(current(), answer)) return
    const saved = { ...stored, ...answer }
    delete saved.passwordEncrypted
    if (!isEqual(stored, saved) && !await db('update', query, saved, { ifUnchanged: row })) continue

    const bookmark = current()
    if (!eligible(bookmark, answer)) return
    // Keep edits made in this window during login and metadata from the
    // stored row. The watcher writes any outstanding local edits normally.
    const local = deepCopy(bookmark)
    const merged = { ...saved }
    for (const key of new Set([...Object.keys(source), ...Object.keys(local)])) {
      if (isEqual(local[key], source[key])) continue
      if (Object.hasOwn(local, key)) merged[key] = local[key]
      else delete merged[key]
    }
    Object.assign(merged, answer)
    delete merged.passwordEncrypted
    if (!isEqual(local, merged)) {
      persisted.set(source.id, saved)
      store.bookmarks.splice(store.bookmarks.findIndex(b => b.id === source.id), 1, merged)
    }
    // Reload and duplicate start from the open tab's settings. Another tab
    // may already have saved the same accepted login.
    const tab = store.tabs.find(t => t.id === opts.tabId)
    if (tab?.from === 'bookmarks' && tab.srcId === source.id && eligible(tab, answer)) {
      store.updateTab(tab.id, answer)
    }
    return
  }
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
  const initial = deepCopy(source)
  const answers = new Map()
  requests.set(id, { title: source.title || source.host, username: source.username, answers })
  opts.bookmarkPasswordRequest = id
  try {
    const session = await open()
    const answer = answers.get(session?.acceptedPasswordPrompt)
    if (answer) await saveAcceptedPassword(initial, answer, eligible, store, opts).catch(store.onError)
    return session
  } finally {
    requests.delete(id)
    answers.clear()
  }
}
