import { nanoid } from 'nanoid'
import { usesSshProfile } from './ssh-auth-fields.js'
import getProxy from './get-proxy.js'
import getSourceBookmark from './get-source-bookmark.js'

// Only checked answers are held, for the lifetime of this create-session call.
// The SSH worker returns the ID of the prompt that authenticated the account.
const requests = new Map()

// A tab carries session state that is not part of a saved connection.
const runtimeFields = new Set([
  'id',
  '_id',
  'passwordEncrypted',
  'from',
  'srcId',
  'status',
  'pane',
  'batch',
  'tabCount',
  'sftpCreated',
  'sshSftpSplitView',
  'sshTunnelResults',
  'displayRaw',
  'autoReConnect',
  '_reloadState',
  'isPinned',
  'oscTitle',
  'autoTitle',
  'keepaliveEnabled',
  'isTransporting',
  'terminalError',
  'sessionStopped',
  'loading',
  'pid',
  'reconnecting',
  'reattaching'
])

const defaultBookmarkGroupId = 'default'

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

function bookmarkTitle (bookmark) {
  const account = bookmark.username ? `${bookmark.username}@` : ''
  const port = bookmark.port ? `:${bookmark.port}` : ''
  return bookmark.title || `${account}${bookmark.host}${port}`
}

function bookmarkTemplate (tab) {
  const bookmark = {}
  for (const key of Object.keys(tab)) {
    if (!runtimeFields.has(key)) {
      bookmark[key] = tab[key]
    }
  }
  // Detach nested values from the reactive tab object.
  return JSON.parse(JSON.stringify(bookmark))
}

function newBookmark (template, answer) {
  const bookmark = {
    ...template,
    ...answer,
    type: template.type || 'ssh',
    id: nanoid()
  }
  bookmark.title = bookmarkTitle({ ...template, ...answer })
  return bookmark
}

function canCreateFromTab (opts, tab) {
  const type = tab?.type || opts.termType
  return !!tab &&
    !opts.shareFrom &&
    !opts.password &&
    !opts.isMFA &&
    !opts.interactiveValues &&
    opts.authType !== 'profiles' &&
    !usesSshProfile(tab) &&
    (!type || ['ssh', 'remote'].includes(type))
}

function saveNewBookmark (store, template, answer, tabId) {
  const bookmark = newBookmark(template, answer)
  store.addItem(bookmark, 'bookmarks')
  const groups = store.bookmarkGroups || []
  const group = groups.find(g => g.id === defaultBookmarkGroupId) || groups[0]
  if (group) {
    group.bookmarkIds = [...new Set([bookmark.id, ...(group.bookmarkIds || [])])]
  }
  const tab = store.tabs?.find(t => t.id === tabId)
  if (tab && typeof store.updateTab === 'function') {
    store.updateTab(tab.id, {
      ...answer,
      from: 'bookmarks',
      srcId: bookmark.id
    })
  }
  return bookmark
}

export async function openBookmarkSession (opts, store, open) {
  delete opts.bookmarkPasswordRequest
  function eligible (item, answer) {
    if (!item || item.isMFA || usesSshProfile(item) || (item.type && !['ssh', 'remote'].includes(item.type))) return false
    const alreadySaved = answer && item.username === answer.username && item.password === answer.password
    if (answer && opts.username && opts.username !== answer.username) return false
    return sameAccount(item, alreadySaved ? { ...opts, username: answer.username } : opts) && sameRoute(item, opts, store)
  }

  const source = getSourceBookmark(opts, { bookmarks: store.bookmarks })
  if (!opts.host || opts.shareFrom || opts.isMFA || opts.interactiveValues ||
      opts.authType === 'profiles') return open()

  // The store mutates records in place. A credential provider can supply
  // opts.password independently of both the stored and live passwords.
  const originalPassword = source?.password
  const liveTab = store.tabs?.find(t => t.id === opts.tabId)
  const originalTabPassword = liveTab?.password
  let target
  if (source) {
    if (!eligible(source)) return open()
    target = { kind: 'bookmark', title: source.title || source.host, username: source.username }
  } else {
    if (!canCreateFromTab(opts, liveTab)) return open()
    const template = bookmarkTemplate(liveTab)
    target = {
      kind: 'new',
      template,
      title: bookmarkTitle(template),
      username: template.username
    }
  }

  const id = nanoid()
  const answers = new Map()
  requests.set(id, { ...target, answers })
  opts.bookmarkPasswordRequest = id
  try {
    const session = await open()
    const answer = answers.get(session?.acceptedPasswordPrompt)
    if (answer) {
      if (target.kind === 'bookmark') {
        const bookmark = getSourceBookmark(opts, { bookmarks: store.bookmarks })
        if (eligible(bookmark, answer) && bookmark.password === originalPassword) {
          if (bookmark.passwordEncrypted) delete bookmark.passwordEncrypted
          store.editItem(bookmark.id, answer, 'bookmarks')
          const tab = store.tabs.find(t => t.id === opts.tabId)
          if (tab?.from === 'bookmarks' && tab.srcId === bookmark.id &&
              tab.password === originalTabPassword && eligible(tab, answer)) {
            store.updateTab(tab.id, answer)
          }
        }
      } else if (!opts.username || opts.username === answer.username) {
        saveNewBookmark(store, target.template, answer, opts.tabId)
      }
    }
    return session
  } finally {
    requests.delete(id)
    answers.clear()
  }
}
