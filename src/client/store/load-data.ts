/**
 * load data from db
 */

import { dbNames, desktopDbNames } from '../common/db-names.ts'
import { fetchInitDataAll } from '../common/db'
import { dismissLoading } from '../common/dismiss-loading'
import { resolveLaunchFile } from '../common/resolve.ts'
import deepCopy from 'json-deep-copy'
import parseInt10 from '../common/parse-int10'
import { infoTabs, statusMap, defaultEnvLang, startupWorkspaceLsKey, localAddrBookmarkLsKey, windowStorageKeys } from '../common/constants'
import { getItemJSON, safeGetItemJSON, restoreWindowStorage } from '../common/safe-local-storage'
import { initWindowState } from './init-state'
import generate from '../common/id-with-stamp'
import { refsStatic } from '../components/common/ref'
import { preloadDefaultTerminal } from '../components/terminal/xterm-loader.js'
import defaultSettings from '../common/default-setting'
import encodes from '../components/bookmark-form/common/encodes'
import { initWsCommon } from '../common/fetch-from-server'
import safeParse from '../common/parse-json-safe'
import initWatch from './watch'
import { observeProfile } from './profile-sync'
import { scheduleStartupTasks } from './startup-tasks.ts'
import { initWidgetAssets } from '../common/widget-assets.ts'
import { parseQuickConnect } from '../common/parse-quick-connect'
import { notifyNodePtyUnavailable } from '../common/node-pty-notification'
import { cliSshAuthFields, mergeSshIdentity, upgradeSshBookmark } from '../common/ssh-auth-fields.ts'

import type { ClientStore } from './store'
import type { StoreState, StoredBookmarkGroup } from './init-state'
import type { TabInput } from './tab'
import type { CommandLine, StartupData } from '../types/startup'
import type { Endpoint } from '../models/profile'
import type { ParsedQuickConnect } from '../common/parse-quick-connect'

type LaunchStore = Pick<ClientStore, 'ipcOpenTab' | 'config' | 'openAbout' | 'commandLineHelp'>
type ProfileData = Pick<StoreState, Exclude<typeof dbNames[number], 'bookmarkGroups'> | 'lastDataUpdateTime'> & {
  bookmarkGroups: StoredBookmarkGroup[]
  addressBookmarksLocal?: StoreState['addressBookmarksLocal']
  bookmarksMap?: StoreState['bookmarksMap']
  initLoadingData?: boolean
}

// The quick-connect parser permits JSON overrides. Check the login fields
// before passing a connection to the SSH identity and path helpers.
function isSshLaunch (tab: ParsedQuickConnect | Endpoint): tab is Endpoint & { type: 'ssh' } {
  if (tab.type !== 'ssh') return false
  for (const field of ['username', 'user', 'password', 'passphrase', 'privateKeyPath', 'certificatePath']) {
    if (tab[field] != null && typeof tab[field] !== 'string') throw new Error('Invalid SSH option: ' + field)
  }
  if (tab.port != null && typeof tab.port !== 'string' && typeof tab.port !== 'number') throw new Error('Invalid SSH port')
  return true
}

function hasOptions (input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === 'object'
}

function getHost (argv: string[] = []): TabInput {
  const arr = argv
  let i = arr.length - 1
  const reg = /^(?:([\w\d-_]+)@)?([\w\d-_]+\.[\w\d-_.]+)(?::([\d]+))?$/
  for (; i >= 0; i--) {
    const str = arr[i]
    const mt = str.match(reg)
    if (mt) {
      const port = mt[3]
      const user = mt[1]
      return {
        host: mt[2],
        username: user,
        port: port ? parseInt10(port) : 22
      }
    }
  }
  return {}
}

export async function openVvFile (store: Pick<ClientStore, 'ipcOpenTab'>, filePath: string) {
  const vv = await import('./open-vv-file')
  return vv.openVvFile(store, filePath)
}

export async function addTabFromCommandLine (store: LaunchStore, opts?: CommandLine | false) {
  if (!opts) {
    return false
  }
  const {
    isHelp,
    helpInfo,
    options = {},
    argv,
    cwd
  } = opts
  if (helpInfo) {
    store.commandLineHelp = helpInfo
  }
  if (isHelp) {
    return store.openAbout(infoTabs.cmd)
  }
  // A .vv connection file, e.g. `electerm /path/to/console.vv`.
  // Checked before the protocol-URL scan below because the two cannot overlap:
  // a path ending in .vv never matches a `scheme://` prefix.
  if (opts.vvFile) {
    return openVvFile(store, opts.vvFile)
  }
  // Commander returns true when --title has no value.
  const title = typeof options.title === 'string' ? options.title : undefined
  const parsedOpts = options.opts && safeParse(options.opts)
  const overrides = hasOptions(parsedOpts) ? parsedOpts : {}
  function mergeCliOptions (base: ParsedQuickConnect): Endpoint | ParsedQuickConnect {
    return isSshLaunch(base) ? mergeSshIdentity(base, overrides, { editIdentityFiles: true }) : { ...base, ...overrides }
  }
  function applyCliAuth (merged: Endpoint | ParsedQuickConnect) {
    if (!isSshLaunch(merged)) return merged
    return cliSshAuthFields(merged, options.privateKeyPath, cwd)
  }
  // Check if argv contains a protocol URL (e.g., ssh://user@host)
  // and use parseQuickConnect for proper parsing
  if (argv && argv.length) {
    const protocolUrl = argv.find(arg =>
      /^(ssh|telnet|rdp|vnc|serial|spice|ftp|http|https|electerm):\/\//i.test(arg)
    )
    if (protocolUrl) {
      const parsed = parseQuickConnect(protocolUrl, { defaultAuthType: false })
      if (parsed) {
        if (parsed.type === 'ssh') {
          if (options.password) parsed.password = options.password
          if (options.passphrase) parsed.passphrase = options.passphrase
        }
        return store.ipcOpenTab(applyCliAuth(mergeCliOptions(parsed)))
      }
    }
  }

  const conf = getHost(argv)
  const update: TabInput = {
    passphrase: options.passphrase,
    password: options.password,
    // port: options.port ? parseInt(options.port, 10) : 22,
    type: 'ssh',
    status: statusMap.processing,
    id: generate(),
    encode: encodes[0],
    envLang: defaultEnvLang,
    enableSsh: !options.sftpOnly,
    pane: options.type || 'terminal',
    term: defaultSettings.terminalType,
    startDirectoryLocal: options.initFolder
  }
  if (options.setEnv) {
    update.setEnv = options.setEnv
  }
  if (title) {
    update.title = title
  }
  if (options.user) {
    update.username = options.user
  }
  if (options.port && parseInt10(options.port)) {
    update.port = parseInt10(options.port)
  }
  if (hasOptions(parsedOpts)) {
    Object.assign(update, overrides)
    update.fromCmdLine = true
  }
  if (options.tp) {
    update.type = options.tp
    update.fromCmdLine = true
  }
  Object.assign(conf, update)
  if (
    (conf.username && conf.host) ||
    (conf.fromCmdLine && (conf.host || conf.type !== 'ssh'))
  ) {
    store.ipcOpenTab(applyCliAuth(conf))
  } else {
    // getHost didn't find a match, try parseQuickConnect for shortcut formats
    // that getHost doesn't support (e.g., user:password@host)
    let parsedFallback: ParsedQuickConnect | null = null
    if (argv && argv.length) {
      for (const arg of argv) {
        if (/^-/.test(arg)) continue
        const result = parseQuickConnect(arg, { defaultAuthType: false })
        if (result && result.host) {
          parsedFallback = result
          break
        }
      }
    }
    if (parsedFallback) {
      // Apply command-line options on top of parsed result
      if (options.password) parsedFallback.password = options.password
      if (options.passphrase) parsedFallback.passphrase = options.passphrase
      if (options.user) parsedFallback.username = options.user
      if (options.port && parseInt10(options.port)) parsedFallback.port = parseInt10(options.port)
      if (title) parsedFallback.title = title
      if (options.setEnv) parsedFallback.setEnv = options.setEnv
      if (options.sftpOnly) parsedFallback.enableSsh = false
      if (options.initFolder) parsedFallback.startDirectoryLocal = options.initFolder
      const merged = mergeCliOptions(parsedFallback)
      if (options.tp) {
        merged.type = options.tp
        merged.fromCmdLine = true
      }
      store.ipcOpenTab(applyCliAuth(merged))
    } else if (
      options.initFolder &&
      store.config.initDefaultTabOnStart &&
      (window.et.restoreWindow === false ||
        (!store.config.restoreSessionOnStart && !store.config.onStartSessions?.length))
    ) {
      window.initFolder = options.initFolder
    }
  }
  if (options.batchOp) {
    refsStatic.get('batch-op-runner')?.runBatchOpFromFile(resolveLaunchFile(options.batchOp, cwd))
  }
}

// The import hint and preview can open together. Share only an in-flight
// read so a later Reload always picks up changes to the file.
let sshConfigRequest: Promise<StoreState['sshConfigs']> | null = null

export default {
  async openInitSessions () {
    const { store } = window
    const initialTab = !window.et.isWebApp && await window.pre.runGlobalAsync('getInitialTab')
    const { restoreSessionOnStart, onStartSessions, initDefaultTabOnStart } = store.config

    if (initialTab) {
      await store.receiveTab(initialTab, 0)
    } else if (window.et.restoreWindow === false) {
      if (initDefaultTabOnStart) store.initFirstTab()
    } else if (restoreSessionOnStart) {
      store.loadWorkspaceState(safeGetItemJSON(startupWorkspaceLsKey))
    } else if (typeof onStartSessions === 'string' && onStartSessions) {
      store.loadWorkspace(onStartSessions)
    } else {
      const arr = Array.isArray(onStartSessions) ? onStartSessions : []
      for (const s of arr) {
        store.onSelectBookmark(s)
      }
      if (!arr.length && initDefaultTabOnStart) {
        store.initFirstTab()
      }
    }

    if (!store.hasNodePty) notifyNodePtyUnavailable()
    const { initTime, loadTime } = window.pre.runSync('getLoadTime')
    if (loadTime !== undefined) {
      store.loadTime = loadTime
    } else {
      const finishLoadTime = Date.now()
      store.loadTime = finishLoadTime - initTime
      window.pre.runSync('setLoadTime', store.loadTime)
    }
    return !!initialTab
  },

  fetchSshConfigItems () {
    if (!sshConfigRequest) {
      sshConfigRequest = window.pre.runGlobalAsync('loadSshConfig')
        .catch(err => {
          console.log('fetchSshConfigItems error', err)
          return []
        })
        .then(arr => {
          window.store.sshConfigs = arr
          return arr
        })
        .finally(() => { sshConfigRequest = null })
    }
    return sshConfigRequest
  },

  confirmLoad () {
    window.store.configLoaded = true
  },

  async initApp (startup?: StartupData) {
    const { store } = window
    const globs = window.et.globs || await (startup?.init || window.pre.runGlobalAsync('init'))
    // Web hosts supply a map here. Desktop already has its startup dictionary.
    if (globs.langMap) window.langMap = globs.langMap
    store.installSrc = globs.installSrc
    store.appPath = globs.appPath
    store.exePath = globs.exePath ?? ''
    store.isPortable = globs.isPortable
    store.widgetLogPath = globs.widgetLogPath || ''
    window.et.restoreWindow = globs.restoreWindow
    store._config = globs.config
    // Preferences can change while loading the UI or waiting for login.
    if ((window.et.globs || startup?.refreshConfig) && !window.et.isWebApp) {
      Object.assign(store._config, await window.pre.runGlobalAsync('readProfile', 'config'))
    }
    preloadDefaultTerminal(store)
    window.et.menuAccelerators = globs.menuAccelerators || []
    window.et.langs = globs.langs
    store.zoom(store.config.zoom, false, true)
    await initWsCommon()
  },

  async initData () {
    const { store } = window
    store.initLoadingData = true
    try {
      const profile = observeProfile(store)
      const preload = window.et.desktopStartup
      delete window.et.desktopStartup
      const startup = preload && await preload.take()
      const names = profile ? desktopDbNames : dbNames
      // Dispatch init first to authorize this document. The DB read still
      // overlaps the common websocket handshake inside initApp.
      const [, loaded, snapshot] = await Promise.all([
        store.initApp(startup),
        fetchInitDataAll(names, startup?.tables),
        profile && (startup?.storage || window.pre.runGlobalAsync('windowStorage'))
      ])
      // Both the batched read and the per-table fallback fill every
      // requested table. Only desktop profiles request local favorites.
      const ext = loaded as ProfileData
      if (profile) {
        // A fresh window can reuse a closed window's slot. Reset both the
        // origin's local keys and the saved mirror before the first tab
        // uses its layout, so reloading cannot bring the old slot back.
        const fresh = window.et.restoreWindow === false
        const state = fresh
          ? Object.fromEntries(Array.from(windowStorageKeys, key => [key, null]))
          : snapshot
        restoreWindowStorage(windowStorageKeys, state)
        if (state) Object.assign(store, initWindowState())
        if (fresh && state) await window.pre.runGlobalAsync('windowStorage', state)
      }
      await store.migrateAIConfigs(ext).catch(store.onError)
      // Local SFTP favorites belong to this profile, never to cloud sync.
      // Read after login. Another window may have migrated the old list
      // and deleted a favorite while this window was locked.
      const added = profile && getItemJSON(localAddrBookmarkLsKey, [])
      if (profile && Array.isArray(added) && added.length) {
        const migrated = await profile.commit('addressBookmarksLocal', {
          migrate: true, added, removed: [], updates: [], order: { before: [], after: added.map(d => d.id) }
        }).catch(store.onError)
        if (migrated) window.localStorage.removeItem(localAddrBookmarkLsKey)
        Object.assign(ext, await fetchInitDataAll(['addressBookmarksLocal']))
      }
      for (const name of names) {
        // seed the watcher snapshot with a *copy* - manate wraps the exact
        // array assigned into the store, so seeding with `ext[name]` itself
        // would alias snapshot and store to one backing array; the watcher's
        // no-change early-return would then skip DB writes forever
        refsStatic.add('oldState-' + name, deepCopy(ext[name]))
      }
      ext.bookmarks = ext.bookmarks.map(upgradeSshBookmark)
      store.prepareBookmarkGroups(ext.bookmarkGroups)
      ext.bookmarksMap = new Map(
        ext.bookmarks.map(d => [d.id, d])
      )
      ext.initLoadingData = false
      Object.assign(store, ext)
      await store.loadActiveItermTheme().catch(store.onError)
      initWidgetAssets()
      const hasInitialTab = await store.openInitSessions()
      // A default terminal reads --init-folder as it mounts.
      const mcp = !hasInitialTab && await store.initCommandLine().catch(store.onError)
      store.confirmLoad()
      initWatch(store, profile)
      if (profile) {
        const launches = await window.pre.runGlobalAsync('windowReady')
        for (const { channel, data } of launches) {
          if (channel === 'open-tab') store.ipcOpenTab(data)
          else addTabFromCommandLine(store, data).catch(store.onError)
        }
      }
      setTimeout(
        () => {
          store.fixProfiles()
          store.fixBookmarkGroups()
        },
        1000
      )
      setTimeout(
        () => {
          store.autoSyncReady = true
        },
        2000
      )
      store.startAutoRunWidgets(mcp || undefined)
        .catch(err => {
          console.error('Failed to start autorun widgets:', err)
        })
      scheduleStartupTasks(store)
    } catch (err) {
      store.initLoadingData = false
      store.startupFailed = true
      dismissLoading()
      store.onError(err)
    }
  },

  async initCommandLine () {
    const opts = await window.pre.runGlobalAsync('initCommandLine')
    addTabFromCommandLine(window.store, opts).catch(window.store.onError)
    return opts && opts.options?.mcp
  },

  addTabFromCommandLine (event: unknown, opts: CommandLine) {
    addTabFromCommandLine(window.store, opts).catch(window.store.onError)
  },

  async checkPendingDeepLink () {
    const pending = await window.pre.runGlobalAsync('getPendingDeepLink')
    if (pending) {
      window.store.ipcOpenTab(pending)
    }
  },

  async checkPendingVvFile () {
    const pending = await window.pre.runGlobalAsync('getPendingVvFile')
    if (pending) {
      addTabFromCommandLine(window.store, pending).catch(window.store.onError)
    }
  },

  parseQuickConnect (url: string) {
    return parseQuickConnect(url)
  }
}
