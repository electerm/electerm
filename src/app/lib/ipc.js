/**
 * ipc main
 */

const {
  ipcMain,
  clipboard,
  app,
  BrowserWindow,
  dialog,
  powerMonitor,
  globalShortcut,
  shell
} = require('electron')
const path = require('path')
const globalState = require('./glob-state')
const {
  windowKey,
  consumeInitialTab,
  getFocusedWindow,
  getWindowByWebContents,
  getWindowState,
  getWindows,
  setCloseAction
} = require('./window-manager')
const { isSameOrigin } = require('./nav-guard')
const log = require('../common/log')
const ipcSyncFuncs = require('./ipc-sync')
const { opaqueHex } = require('./startup-theme')
const { getOverlayColors } = require('./title-bar')
const { dbAction: databaseAction, tables } = require('./db')
const { withChatFiles, stageChatImage, discardChatImage } = require('./ai-chat-files')
const { dbAction, saveAIChatImageTurn } = withChatFiles(databaseAction)
const { createLoadInitData } = require('./init-data')
// The upgrade module owns the "a brand new db has to be seeded before anyone
// reads it" rule, so the batched read asks it first. Called (not required)
// lazily: `upgrade` is a getter for the default-data modules, which stay off
// the pre-window startup path until the renderer actually asks for data.
const loadInitData = createLoadInitData(dbAction, tables, () => upgrade().ensureDbInit())
const installSrc = require('./install-src')
const { getConfig } = require('./get-config')
const {
  listWidgets,
  listWidgetInstances,
  clientAssetEvents,
  runWidget,
  stopWidget,
  runWidgetFunc,
  callWidgetFunc,
  importWidget,
  importWidgetFromSource,
  importWidgetFromRegistry,
  deleteWidget
} = require('../widgets/load-widget')
const widgetLog = require('../widgets/instance-log')
const cssBus = require('../widgets/css-bus')
const { getUserWidgetDir } = require('../widgets/paths')
const {
  checkMigrate,
  migrate
} = require('../migrate/migrate-1-to-2')
const {
  setPassword,
  initPassword,
  getPasswordState,
  checkPassword
} = require('./auth')
const initServer = require('./init-server')
const { getOsLocale, resolveLanguage, loadLocale, langs } = require('./locales')
const { saveUserConfig: persistUserConfig, sharedSettings } = require('./user-config-controller')
const { withHotkeyRegistration, initShortCut } = require('./shortcut')
const lastStateManager = require('./last-state')
const { createDialogLastDir } = require('./dialog-last-dir')
const {
  registerDeepLink,
  unregisterDeepLink,
  checkProtocolRegistration
} = require('./deep-link')
const {
  packInfo,
  appPath,
  isDev,
  isMac,
  isWin,
  exePath,
  isPortable,
  sshKeysPath
} = require('../common/app-props')
const {
  getScreenSize,
  maximize,
  unmaximize
} = require('./window-control')
// `../upgrade` pulls in the whole default-data set (db-defaults,
// default-local-bookmarks, init-db, version-upgrade). Not needed to open the
// window: first use is the renderer's startup db read (loadInitData awaits its
// ensureDbInit so a fresh db is seeded before the tables are read), later ones
// are the upgrade calls. Require it lazily so it stays off the pre-window path.
let upgradeMod
const upgrade = () => (upgradeMod || (upgradeMod = require('../upgrade')))
const initApp = require('./init-app')
const { encryptAsync, decryptAsync } = require('./enc')
const { safeEncrypt, safeDecrypt } = require('./safe-storage')
const { initCommandLine, prepareMcpLaunch, startPendingMcp, relaunch } = require('./command-line')

// Security: whitelist of safe environment variables for Linux/Mac/Windows
const SAFE_ENV_KEYS = [
  'SHELL', 'TERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'COLORTERM',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'LC_TERMINAL', 'LC_TERMINAL_VERSION',
  'HOME', 'USER', 'LOGNAME', 'USERNAME',
  'PATH', 'PATHEXT',
  'TMPDIR', 'TMP', 'TEMP',
  'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_SESSION_TYPE', 'XDG_RUNTIME_DIR',
  'XDG_DATA_DIRS', 'XDG_CONFIG_DIRS', 'XDG_CURRENT_DESKTOP', 'XDG_SEAT', 'XDG_VTNR',
  'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'SSH_CLIENT', 'SSH_CONNECTION', 'SSH_TTY',
  'NODE_PATH', 'NODE_ENV', 'NVM_DIR', 'NVM_BIN',
  'NPM_CONFIG_PREFIX', 'NPM_CONFIG_CACHE',
  'GIT_EDITOR', 'GIT_PAGER', 'GIT_TERMINAL_PROMPT',
  'EDITOR', 'VISUAL', 'PAGER',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles',
  'ComSpec', 'SystemRoot', 'SystemDrive', 'USERPROFILE', 'USERDOMAIN',
  'COMPUTERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
  'Apple_PubSub_Socket_Render',
  'DBUS_SESSION_BUS_ADDRESS', 'DESKTOP_SESSION', 'GNOME_DESKTOP_SESSION_ID', 'KDE_FULL_SESSION',
  'CI', 'DOCKER_HOST', 'CONTAINER'
]

// Security: the dynamic IPC bridges (runGlobalAsync / runSync) only dispatch to
// functions that are explicitly wired into the dispatch object as own properties.
// Checking `hasOwnProperty` (instead of a hand-maintained name list) means the
// allowlist can never drift from the real exports, and it blocks prototype-chain
// pivots like 'constructor', 'toString', '__proto__', 'hasOwnProperty' (CWE-863 / CWE-749).
function isExportedIpcFunc (obj, name) {
  return Object.prototype.hasOwnProperty.call(obj, name) && typeof obj[name] === 'function'
}

// Only the main app window's own document may use the dynamic IPC bridges. This blocks
// any other renderer frame (webviews, popups, or an attacker page that navigated the
// window) from reaching runGlobalAsync / runSync (CWE-863 / CWE-749).
//
// The webContents identity alone is not enough: a navigated window keeps both
// that object and the preload bridge, so the sender frame's origin has to
// still be ours (./nav-guard.js enforces the same thing at the navigation).
// `event.senderFrame` is null once the frame is gone (reload/crash race).
function isTrustedIpcSender (event) {
  return !!getWindowByWebContents(event.sender) &&
    !!event.senderFrame &&
    isSameOrigin(event.senderFrame.url, globalState.get('appOrigin'))
}

function createNewWindow (options) {
  return require('./create-window').createWindow(globalState.get('config'), options)
}

let ipcInitialized = false

// Electron 43 made file dialogs default to Downloads and stopped the OS from
// restoring the last used directory, so we keep that memory ourselves. See
// ./dialog-last-dir.js.
const dialogLastDir = createDialogLastDir({
  get: (key) => lastStateManager.get(key),
  set: (key, value) => lastStateManager.set(key, value),
  log: console
})

let serverStart

function initAppServer (startup) {
  // Two windows can open during the same launch. Keep one server and one
  // current settings object, even if the first window is still starting.
  if (!serverStart) {
    serverStart = prepareServer(startup).catch(err => {
      serverStart = null
      throw err
    })
  }
  return serverStart
}

async function prepareServer (startup) {
  const {
    credentials, config
  } = await getConfig(globalState.get('serverInited'), startup)
  // must happen before the server child is forked: it opens its own log level
  // from the inherited ELECTERM_DEBUG (see ../server/child-process.js)
  log.setDebugMode(!!config.debug)
  const sysLocale = getOsLocale()
  config.language = resolveLanguage(config.language, sysLocale)
  if (!globalState.get('serverInited')) await initPassword(credentials)
  // Create the native window while the backend starts. Only navigation
  // depends on the child successfully binding its port.
  const ready = startServer(config, sysLocale)
  ready.catch(() => { serverStart = null })
  return { ready }
}

async function startServer (config, sysLocale) {
  if (!globalState.get('serverInited')) {
    const child = await initServer(config, {
      ...process.env,
      widgetRoot: getUserWidgetDir(),
      widgetAppOrigin: `http://127.0.0.1:${isDev ? process.env.devPort || 5570 : config.port}`,
      appPath,
      sshKeysPath
    }, sysLocale)
    child.on('message', (m) => {
      if (m && m.showFileInFolder) {
        if (!isMac) {
          shell.showItemInFolder(m.showFileInFolder)
        }
      }
    })
    globalState.set('serverInited', true)
  }
  globalState.set('config', config)
}

// The app renderer is a plain window on http://127.0.0.1:<port>; devtools, the
// widget iframes (electerm-widget://) and about:blank are webContents too, and
// styling any of those would be pointless or wrong.
const NON_APP_SCHEME = /^(devtools|electerm-widget|chrome|chrome-extension|about|data):/i

function appWindows () {
  return getWindows().map(win => win.webContents).filter(wc => (
    !wc.isDestroyed() &&
    wc.getType() === 'window' &&
    !NON_APP_SCHEME.test(wc.getURL() || '')
  ))
}

// Each window applies widget changes locally and reads a snapshot on reload.
function broadcastWidgetEvent (event, payload) {
  for (const wc of appWindows()) {
    try {
      wc.send(event, payload)
    } catch (e) {}
  }
}

let profileRevision = 0

// Only send the collection name. Each document reads the new snapshot
// after authorization, so a locked or reloading window receives no data.
function notifyProfileChange (name, except) {
  profileRevision++
  for (const wc of appWindows()) {
    if (wc === except || !isSameOrigin(wc.getURL(), globalState.get('appOrigin'))) continue
    try {
      wc.send('profile-change', name)
    } catch {
      // A renderer reloading during a write will take a fresh snapshot.
    }
  }
}

const { checkHotkey, saveUserConfig } = withHotkeyRegistration(globalShortcut, getFocusedWindow, persistUserConfig)
const profile = require('./profile-data').createProfileData({
  dbAction,
  tables,
  saveUserConfig,
  getConfig: sharedSettings,
  notify: notifyProfileChange
})

function initIpc () {
  if (ipcInitialized) {
    return
  }
  ipcInitialized = true
  // Widget stylesheets are applied in the renderer (see
  // client/common/widget-style-host.js), so a widget's css travels as an ipc
  // event to every app window. Same code path on desktop and in the web app:
  // only this transport differs.
  cssBus.configure(payload => broadcastWidgetEvent('widget-css', payload))
  clientAssetEvents.on('change', payload => broadcastWidgetEvent('widget-assets', payload))
  powerMonitor.on('resume', () => {
    getWindows().forEach(win => win.webContents.send('power-resume', null))
  })
  async function init (documents, documentId) {
    const { required: locked, recoveryFile } = getPasswordState()
    if (!locked && !documents.authorize(documentId)) throw new Error('Desktop document unavailable')
    // A reload reuses the sender's WebContents and misses notifications
    // for its previous document's writes. Read after those saves drain.
    // Authorize first so the parallel startup reads can proceed.
    const { config, revision } = await profile.enqueue(() => ({
      config: globalState.get('config'),
      revision: profileRevision
    }))
    const { language, lang } = loadLocale(config.language)
    const win = getWindowByWebContents(documents.owner(documentId))
    const globs = {
      profileRevision: revision,
      restoreWindow: getWindowState(win).restore,
      passwordRecoveryFile: recoveryFile,
      config: { ...config, language, requireAuth: locked, tokenElecterm: documentId },
      langs,
      installSrc,
      appPath,
      exePath,
      isPortable,
      // where running widgets write their logs; the widget manager reads them
      // straight off disk (see widgets/instance-log.js)
      widgetLogPath: widgetLog.getLogDir()
    }
    globs.menuAccelerators = initApp(lang, globs.config)
    initShortCut(globalShortcut, getFocusedWindow, config)
    return globs
  }

  ipcMain.on('open-common-channel', (event, token) => {
    const [port] = event.ports
    if (!port) return
    const common = globalState.get('desktopCommon')
    if (!isTrustedIpcSender(event) || event.senderFrame !== event.sender.mainFrame || !common) {
      port.postMessage({ action: 'close', error: 'Common channel unavailable' })
      port.close()
      return
    }
    common.open(event.sender, port, token)
  })

  function sessionHost (event) {
    const host = globalState.get('desktopSessions')
    if (!isTrustedIpcSender(event) || event.senderFrame !== event.sender.mainFrame || !host) {
      throw new Error('Desktop session unavailable')
    }
    return host
  }
  ipcMain.handle('attach-session-port', (event, request) => sessionHost(event).attach(event, request))
  ipcMain.handle('release-session', (event, request) => sessionHost(event).release(event, request))

  ipcMain.on('sync-func', (event, { name, args }) => {
    if (!isTrustedIpcSender(event) || !isExportedIpcFunc(ipcSyncFuncs, name)) {
      console.error('[security] blocked IPC call: ' + name)
      return
    }
    const funcArgs = name === 'isMaximized'
      ? [getWindowByWebContents(event.sender), ...args]
      : args
    const result = ipcSyncFuncs[name](...funcArgs)
    // Storage keys are computed when the renderer modules load, before init.
    if (name === 'getConstants') result.windowSlot = getWindowState(getWindowByWebContents(event.sender)).slot
    // Electron 44 made the clipboard module async: clipboard.readText() now
    // returns a Promise. A Promise cannot be structured-cloned into a sync IPC
    // reply, so assigning one to event.returnValue throws "An object could not
    // be cloned." and the renderer's sendSync fails with "reply was never sent".
    // Settling it here keeps window.pre.readClipboard() synchronous, which the
    // client depends on -- hasFileInClipboardText() is called during render.
    // Assigning event.returnValue asynchronously is supported: the renderer
    // blocks until it is set.
    if (result && typeof result.then === 'function') {
      result.then(
        (value) => {
          event.returnValue = value
        },
        (err) => {
          // Must always reply, or the renderer's sendSync blocks forever.
          console.error('[ipc] sync-func ' + name + ' failed:', err)
          event.returnValue = null
        }
      )
    } else {
      event.returnValue = result
    }
  })
  const asyncGlobals = {
    readClipboardPng: async () => {
      // Electron 44 replaced readImage() with the ClipboardItem API.
      if (clipboard.readImage) return clipboard.readImage().toPNG().toString('base64')
      const item = (await clipboard.read()).find(item => item.types.includes('image/png'))
      if (!item) return ''
      const png = await item.getType('image/png')
      return Buffer.from(await png.arrayBuffer()).toString('base64')
    },
    startDesktopUpdate: options => require('./desktop-update').startDesktopUpdate(options),
    cancelDesktopUpdate: () => require('./desktop-update').cancelDesktopUpdate(),
    confirmExit: () => {
      globalState.set('confirmExit', true)
    },
    lookup: (...args) => require('../common/lookup')(...args),
    loadSshConfig: (...args) => require('./ssh-config')(...args),
    listSerialPorts: () => require('./serial-port').listSerialPorts(),
    loadFontList: () => require('./font-list').loadFontList(),
    doUpgrade: (...args) => upgrade().doUpgrade(...args),
    checkDbUpgrade: (...args) => upgrade().checkDbUpgrade(...args),
    checkMigrate,
    migrate,
    checkHost: (...args) => require('./check-host').checkHost(...args),
    getExitStatus: () => globalState.get('exitStatus'),
    setExitStatus: (status) => {
      globalState.set('exitStatus', status)
    },
    encryptAsync,
    decryptAsync,
    safeEncrypt: (str) => safeEncrypt(str),
    safeDecrypt: (str) => safeDecrypt(str),
    newWindow: async () => {
      return !!(await createNewWindow())
    },
    getScreenSize,
    closeApp: (win, closeAction = '') => {
      setCloseAction(win, closeAction)
      win.close()
    },
    exit: win => {
      win.close()
    },
    quit: () => {
      globalState.set('quitting', true)
      app.quit()
    },
    restart: () => {
      globalState.set('quitting', true)
      relaunch()
      app.quit()
    },
    setCloseAction: (win, closeAction = '') => {
      setCloseAction(win, closeAction)
    },
    minimize: win => {
      win.minimize()
    },
    // Used by the terminal bell desktop notification: clicking it brings
    // electerm back from another window or from the taskbar.
    focusWindow: win => {
      if (!win || win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    },
    listItermThemes: id => require('./iterm-theme').listItermThemes(id),
    maximize,
    unmaximize,
    openDevTools: win => {
      win.webContents.openDevTools()
    },
    setWindowSize: (win, update) => {
      // Windows saves native placement directly from BrowserWindow events.
      if (!isWin) lastStateManager.set(windowKey('windowSize', getWindowState(win).slot), update)
    },
    AIchat: (...args) => require('./ai').AIchat(...args),
    AIchatWithTools: (...args) => require('./ai').AIchatWithTools(...args),
    AIlistModels: (...args) => require('./ai').AIlistModels(...args),
    getStreamContent: (...args) => require('./ai').getStreamContent(...args),
    stopStream: (...args) => require('./ai').stopStream(...args),
    abortAIRequest: (...args) => require('./ai').abortAIRequest(...args),
    setTitle: (win, title) => {
      win && win.setTitle(packInfo.name + ' - ' + title)
    },
    setBackgroundColor: (win, color) => {
      win && win.setBackgroundColor(color === null ? '#00000000' : opaqueHex(color))
    },
    // Windows + system title bar only (window controls overlay)
    setTitleBarOverlay: (win, opts = {}) => {
      if (win && process.platform === 'win32' && globalState.get('systemTitleBar')) {
        win.setTitleBarOverlay(getOverlayColors({ 'main-dark': opts.color, text: opts.symbolColor }))
      }
    },
    changeHotkey: hotkey => profile.enqueue(() => checkHotkey(hotkey)),
    // No renderer-supplied options: the main process owns platform/execPath.
    // `packaged` is the guard against a dev run, where execPath is Electron.
    getElectermCommandStatus: () =>
      require('./install-command').getCommandStatus({ packaged: app.isPackaged }),
    installElectermCommand: () =>
      require('./install-command').installCommand({ packaged: app.isPackaged }),
    uninstallElectermCommand: () =>
      require('./install-command').uninstallCommand({ packaged: app.isPackaged }),
    explorerContextMenu: action => require('./explorer-context-menu').explorerContextMenu(action, app.isPackaged),
    watchFile: (win, path) => require('./watch-file').watchFile(path, win.webContents),
    unwatchFile: (win, path) => require('./watch-file').unwatchFile(path, win.webContents),
    openFileWithEditor: (...args) => require('./open-file-with-editor').openFileWithEditor(...args),
    // open an RDP bookmark with the local Windows client, see ./native-rdp-win.js
    launchNativeRdp: (...args) => require('./native-rdp-win').launchNativeRdp(...args),
    listWidgets,
    // user widgets: main-process functions their own UI calls, install and
    // uninstall of a widget folder
    callWidgetFunc,
    importWidget,
    importWidgetFromSource,
    importWidgetFromRegistry,
    deleteWidget,
    registerDeepLink,
    unregisterDeepLink,
    checkProtocolRegistration,
    // macOS RDP with Control/Command swapped: the renderer sends Cmd as Ctrl,
    // but a registered app-menu accelerator (Cmd+C/V/A/Z/X) is consumed by
    // AppKit before the page sees the keydown, so those keys would never reach
    // the remote. The renderer scopes this to "the swapped canvas has focus".
    setRdpSwapCtrlCmd: (win, active) => {
      win.webContents.setIgnoreMenuShortcuts(!!active)
    },
    getEnv: (key) => {
      if (key) {
        return SAFE_ENV_KEYS.includes(key) ? process.env[key] : ''
      }
      return Object.fromEntries(
        SAFE_ENV_KEYS
          .filter(k => process.env[k] !== undefined)
          .map(k => [k, process.env[k]])
      )
    }
  }
  const windowScopedAsyncFuncs = new Set([
    'getScreenSize',
    'closeApp',
    'exit',
    'setCloseAction',
    'minimize',
    'maximize',
    'unmaximize',
    'openDevTools',
    'focusWindow',
    'setWindowSize',
    'watchFile',
    'unwatchFile',
    'setTitle',
    'setBackgroundColor',
    'setTitleBarOverlay',
    'setRdpSwapCtrlCmd'
  ])
  const authorizedAction = action => (documents, id, ...args) => {
    if (!documents.isAuthorized(id)) throw new Error('auth required')
    return action(...args)
  }
  const authorizedOwner = action => (documents, id, ...args) => {
    if (!documents.isAuthorized(id)) throw new Error('auth required')
    return action(documents.owner(id), ...args)
  }
  function writeProfile (owner, name, write) {
    return profile.enqueue(async () => {
      const result = await write()
      notifyProfileChange(name, owner)
      return result
    })
  }
  let lastAutoSync = 0
  let tabTransfers
  function transfers () {
    tabTransfers ??= require('./tab-transfer').createTabTransfers(() => globalState.get('desktopSessions'))
    return tabTransfers
  }
  const documentGlobals = {
    autoSyncDue: authorizedAction(interval => {
      const sync = globalState.get('config').syncSetting
      return sync?.autoSync && sync.autoSyncInterval === interval && Date.now() - lastAutoSync >= interval * 60000
    }),
    recordAutoSync: authorizedAction(() => { lastAutoSync = Date.now() }),
    init,
    // Validate the preload after any writes queued while the UI was loading.
    getProfileRevision: authorizedAction(() => profile.enqueue(() => profileRevision)),
    // The few direct writers (startup migrations and attachment storage)
    // participate in the same queue as ordinary watched changes.
    loadInitData: authorizedAction(names => profile.enqueue(() => loadInitData(names))),
    dbAction: authorizedOwner((owner, name, op, ...args) => {
      const run = () => dbAction(name, op, ...args)
      if (!profile.collections.has(name)) return run()
      if (['insert', 'update', 'remove'].includes(op)) return writeProfile(owner, name, run)
      return profile.enqueue(run)
    }),
    saveUserConfig: authorizedOwner((owner, patch) =>
      writeProfile(owner, 'config', () => saveUserConfig(patch))),
    pasteClipboard: authorizedOwner(owner => owner.paste()),
    // Quit must wait for cleanup if the window closes during a paste.
    stageChatImage: (documents, id, ...args) =>
      profile.enqueue(() => stageChatImage(documents, id, ...args)),
    // Closing the panel can release its drafts while a send is still reading them.
    discardChatImage: (documents, id, name) => profile.enqueue(() => discardChatImage(id, name)),
    saveAIChatImageTurn: (documents, id, row) => {
      if (!documents.isAuthorized(id)) throw new Error('auth required')
      return writeProfile(documents.owner(id), 'aiChatHistory', () => saveAIChatImageTurn(row, id))
    },
    commitProfileChange: authorizedOwner(profile.commit),
    restoreProfile: authorizedOwner(profile.restore),
    readProfile: authorizedAction(name => profile.enqueue(() => {
      if (name === 'config') return sharedSettings()
      if (!profile.collections.has(name)) throw new Error('Unknown profile collection')
      return loadInitData([name])
    })),
    initCommandLine: authorizedOwner(owner => {
      const state = getWindowState(getWindowByWebContents(owner))
      const launch = state.launch
      state.launch = null
      return launch || (!state.secondary && initCommandLine())
    }),
    moveTabToNewWindow: async (documents, from, position = {}) => {
      if (!documents.isAuthorized(from)) return false
      const win = getWindowByWebContents(documents.owner(from))
      const sourceBounds = win.getNormalBounds()
      const hasPosition = Number.isFinite(position.x) && Number.isFinite(position.y)
      const bounds = {
        ...sourceBounds,
        x: hasPosition ? Math.round(position.x - sourceBounds.width / 2) : sourceBounds.x + 24,
        y: hasPosition ? Math.round(position.y - 24) : sourceBounds.y + 24
      }
      const target = await createNewWindow({ initialTab: { from }, bounds })
      return getWindowState(target)?.transfer || false
    },
    getInitialTab: (documents, to) => {
      if (!documents.isAuthorized(to)) throw new Error('auth required')
      const win = getWindowByWebContents(documents.owner(to))
      const initial = consumeInitialTab(win)
      if (!initial) return null
      const { finishTransfer } = getWindowState(win)
      if (!documents.isAuthorized(initial.from)) return finishTransfer(false)
      return transfers().request(documents, initial.from, to, finishTransfer)
    },
    requestTabDrop: async (documents, to, slot, dragId) => {
      const source = getWindows().find(win => getWindowState(win).slot === slot)
      if (!source || typeof dragId !== 'string') return false
      const offer = await transfers().request(documents, getWindowState(source).readyDocument, to, ticket => {
        source.webContents.send('tab-drop', { dragId, ticket })
      })
      // DOM focus alone would leave keystrokes going to the source shell.
      // Don't steal focus if the user switched away during a confirmation.
      if (offer && BrowserWindow.getFocusedWindow() === source) {
        getWindowByWebContents(documents.owner(to))?.focus()
      }
      return offer
    },
    setTabMoveConfirming: (...args) => transfers().setTabMoveConfirming(...args),
    offerTab: (...args) => transfers().offerTab(...args),
    claimTab: (...args) => transfers().claimTab(...args),
    // The backend port (hence the localStorage origin) can change on
    // restart. Keep each slot's encrypted workspace and UI state together.
    windowStorage: authorizedOwner((owner, snapshot) => {
      const key = windowKey('windowStorage', getWindowState(getWindowByWebContents(owner)).slot)
      return profile.enqueue(() => snapshot === undefined
        ? lastStateManager.read(key)
        : lastStateManager.set(key, snapshot))
    }),
    windowReady: authorizedOwner(owner => {
      const win = getWindowByWebContents(owner)
      const state = getWindowState(win)
      state.restore = true
      state.readyDocument = globalState.get('desktopDocuments').current(owner)
      return state.pendingLaunches.splice(0)
    }),
    remoteDesktop: (documents, id, ...args) => {
      if (!documents.isAuthorized(id)) throw new Error('auth required')
      const run = () => require('./remote-desktop').dispatch(documents, id, ...args)
      // Serialize local preference patches and reads across windows without
      // delaying signaling or live input behind storage operations.
      return ['savePreferences', 'preferences', 'hostState'].includes(args[0]) ? profile.enqueue(run) : run()
    },
    listAgentIdentities: authorizedAction(setting => require('./ssh-smart-card').listAgentIdentities(setting)),
    changeSshProvider: authorizedAction((action, pin) => require('./ssh-smart-card').changeProvider(async () => {
      const result = await dialog.showOpenDialog(globalState.get('win'), {
        title: 'Choose a trusted PKCS#11 library',
        message: 'Choose the installed PKCS#11 library for your smart card.',
        buttonLabel: action === 'load' ? 'Load into SSH agent' : 'Unload from SSH agent',
        properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent']
      })
      return result.filePaths[0]
    }, action, pin)),
    trashItem: authorizedAction(file => {
      if (!path.isAbsolute(file)) throw new Error('Expected an absolute path')
      const target = path.resolve(file)
      if (target === path.parse(target).root) throw new Error('Cannot trash a filesystem root')
      return shell.trashItem(target)
    }),
    createRemoteEditorFile: (...args) => require('./remote-editor-files').createRemoteEditorFile(...args),
    remoteEditorSaved: (...args) => require('./remote-editor-files').remoteEditorSaved(...args),
    closeRemoteEditorFile: (...args) => require('./remote-editor-files').closeRemoteEditorFile(...args),
    // Widget results can contain credentials, including the full MCP URL.
    listWidgetInstances: authorizedAction(listWidgetInstances),
    runWidget: authorizedAction(runWidget),
    stopWidget: authorizedAction(stopWidget),
    runWidgetFunc: authorizedAction(runWidgetFunc),
    prepareMcpLaunch: authorizedAction(prepareMcpLaunch),
    startPendingMcp: authorizedAction(key => startPendingMcp(key, runWidget)),
    checkPassword: (documents, id, password) => checkPassword(password) && documents.authorize(id),
    setPassword: (documents, id, password) => {
      if (!documents.isAuthorized(id)) return false
      return profile.enqueue(() => setPassword(password))
    }
  }
  ipcMain.handle('async', (event, { name, args }) => {
    if (isTrustedIpcSender(event)) {
      if (isExportedIpcFunc(asyncGlobals, name)) {
        if (windowScopedAsyncFuncs.has(name)) {
          return asyncGlobals[name](getWindowByWebContents(event.sender), ...args)
        }
        return asyncGlobals[name](...args)
      }
      if (isExportedIpcFunc(documentGlobals, name) && event.senderFrame === event.sender.mainFrame) {
        const documents = globalState.get('desktopDocuments')
        if (!documents) throw new Error('Desktop backend unavailable')
        return documentGlobals[name](documents, documents.current(event.sender), ...args)
      }
    }
    console.error('[security] blocked IPC call: ' + name)
  })
  ipcMain.handle('show-open-dialog-sync', async (event, ...args) => {
    if (!isTrustedIpcSender(event)) {
      console.error('[security] blocked IPC call: show-open-dialog-sync')
      return
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts = args[0] && typeof args[0] === 'object' ? args[0] : {}
    const res = dialog.showOpenDialogSync(
      win,
      ...await dialogLastDir.withDefaultPath(args, 'open')
    )
    dialogLastDir.rememberOpenResult(opts, res)
    return res
  })
  ipcMain.handle('show-save-dialog', async (event, ...args) => {
    if (!isTrustedIpcSender(event)) {
      console.error('[security] blocked IPC call: show-save-dialog')
      return
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showSaveDialog(
      win,
      ...await dialogLastDir.withDefaultPath(args, 'save')
    )
    dialogLastDir.rememberSaveResult(res)
    return res
  })
}

exports.initIpc = initIpc
exports.initAppServer = initAppServer
exports.pendingProfileWrites = profile.pending
