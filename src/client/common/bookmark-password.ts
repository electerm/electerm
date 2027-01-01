import { nanoid } from 'nanoid'
import { usesSshProfile } from './ssh-auth-fields.ts'
import getProxy from './get-proxy.ts'
import getSourceBookmark from './get-source-bookmark.ts'
import type { DataId, Identified } from './bookmark-types'
import type { Endpoint } from '../models/profile'

interface Connection extends Endpoint {
  from?: string
  srcId?: DataId | null
  passwordEncrypted?: boolean
  bookmarkPasswordRequest?: string
}

type Bookmark = Connection & Identified
export type Login = {
  username: string
  password: string
  discoverSshKeysWithPassword?: boolean
}

interface BookmarkSessionActions {
  applyProfile(hop: Endpoint): Endpoint
  addItem(bookmark: Bookmark, collection: 'bookmarks'): void
  editItem(id: DataId, answer: Login, collection: 'bookmarks'): void
  updateTab(id: DataId, patch: Login & { from?: 'bookmarks', srcId?: string }): void
}

interface Group { id: DataId, bookmarkIds?: DataId[] }

interface BookmarkStore extends BookmarkSessionActions {
  config: { proxy?: unknown, enableGlobalProxy?: boolean }
  bookmarks: readonly Bookmark[]
  tabs: readonly Bookmark[]
  bookmarkGroups: readonly (string | Group)[]
}

type Target = { title?: string, username?: string } & (
  | { kind: 'bookmark' }
  | { kind: 'new', template: Connection }
)
type PasswordRequest = Target & { answers: Map<string, Login> }

// Only checked answers are held, for the lifetime of this create-session call.
// The SSH worker returns the ID of the prompt that authenticated the account.
const requests = new Map<string | undefined, PasswordRequest>()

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

export function getBookmarkPasswordRequest (id?: string) {
  return requests.get(id)
}

export function sameAccount (a: Endpoint, b: Endpoint) {
  return a.host === b.host && Number(a.port || 22) === Number(b.port || 22) &&
    (a.username || '') === (b.username || '')
}

// Private hostnames can resolve to different machines behind different proxies
// or jump hosts. Recheck the route along with the account before writing.
export function sameRoute (item: Connection, opts: Connection, store: BookmarkStore) {
  if (getProxy(item, store.config) !== opts.proxy) return false
  const hops = item.connectionHoppings || []
  const connected = opts.connectionHoppings || []
  if (hops.length !== connected.length) return false
  if (!hops.length) return !!opts.proxy || (item.proxyCommand || '') === (opts.proxyCommand || '')
  return !!item.hasHopping === !!opts.hasHopping &&
    hops.every((hop, i) => sameAccount(store.applyProfile(hop), connected[i]))
}

function bookmarkTitle (bookmark: Connection) {
  const account = bookmark.username ? `${bookmark.username}@` : ''
  const port = bookmark.port ? `:${bookmark.port}` : ''
  return bookmark.title || `${account}${bookmark.host}${port}`
}

function bookmarkTemplate (tab: Bookmark): Connection {
  const bookmark: Record<string, unknown> = {}
  for (const key of Object.keys(tab)) {
    if (!runtimeFields.has(key)) {
      bookmark[key] = tab[key]
    }
  }
  // Detach nested values from the reactive tab object.
  return JSON.parse(JSON.stringify(bookmark))
}

function newBookmark (template: Connection, answer: Login) {
  const bookmark = {
    ...template,
    ...answer,
    type: template.type || 'ssh',
    id: nanoid()
  }
  bookmark.title = bookmarkTitle({ ...template, ...answer })
  return bookmark
}

function canCreateFromTab (opts: Connection, tab?: Bookmark): tab is Bookmark {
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

function saveNewBookmark (store: BookmarkStore, template: Connection, answer: Login, tabId?: DataId) {
  const bookmark = newBookmark(template, answer)
  store.addItem(bookmark, 'bookmarks')
  const groups = store.bookmarkGroups || []
  const group = groups.find((g): g is Group => typeof g !== 'string' && g.id === defaultBookmarkGroupId) ||
    groups.find(g => typeof g !== 'string')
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

export async function openBookmarkSession<Result extends { pid?: string, acceptedPasswordPrompt?: string } | string | null | undefined> (
  opts: Connection, store: BookmarkStore, open: () => Result | Promise<Result>
) {
  delete opts.bookmarkPasswordRequest
  function eligible (item?: Bookmark, answer?: Login): item is Bookmark {
    if (!item || item.isMFA || usesSshProfile(item) || (item.type && !['ssh', 'remote'].includes(item.type))) return false
    const alreadySaved = answer && item.username === answer.username && item.password === answer.password
    if (answer && opts.username && opts.username !== answer.username) return false
    return sameAccount(item, alreadySaved ? { ...opts, username: answer.username } : opts) && sameRoute(item, opts, store)
  }

  const source = getSourceBookmark(opts, { bookmarks: store.bookmarks })
  if (!opts.host || opts.shareFrom || opts.isMFA || opts.interactiveValues ||
      opts.authType === 'profiles') return open()

  let target: Target
  if (source) {
    if (!eligible(source)) return open()
    target = { kind: 'bookmark', title: source.title || source.host, username: source.username }
  } else {
    const tab = store.tabs?.find(t => t.id === opts.tabId)
    if (!canCreateFromTab(opts, tab)) return open()
    const template = bookmarkTemplate(tab)
    target = {
      kind: 'new',
      template,
      title: bookmarkTitle(template),
      username: template.username
    }
  }

  const id = nanoid()
  const answers = new Map<string, Login>()
  requests.set(id, { ...target, answers })
  opts.bookmarkPasswordRequest = id
  try {
    const session = await open()
    const prompt = typeof session === 'object' && session?.acceptedPasswordPrompt
    const answer = prompt && answers.get(prompt)
    if (answer) {
      if (target.kind === 'bookmark') {
        const bookmark = getSourceBookmark(opts, { bookmarks: store.bookmarks })
        if (eligible(bookmark, answer)) {
          if (bookmark.passwordEncrypted) delete bookmark.passwordEncrypted
          store.editItem(bookmark.id, answer, 'bookmarks')
          const tab = store.tabs.find(t => t.id === opts.tabId)
          if (tab?.from === 'bookmarks' && tab.srcId === bookmark.id && eligible(tab, answer)) {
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
