const {
  BrowserWindow, screen, dialog, app, shell
} = require('electron')
const { resolve } = require('path')
const {
  isDev, packInfo, iconPath, isMac, isWin,
  minWindowWidth, minWindowHeight
} = require('../common/runtime-constants')
const defaults = require('../common/default-setting')
const {
  getWindowSize,
  trackWindowPlacement,
  repairFullScreenGeometry
} = require('./window-control')
const {
  ensureWindowVisible,
  applyWindowsWindowBounds,
  createDisplayRefitter
} = require('./window-restore')
const { onClose } = require('./on-close')
const { initIpc, initAppServer } = require('./ipc')
const { disableShortCuts } = require('./key-bind')
const _ = require('./lodash.js')
const getPort = require('./get-port')
const globalState = require('./glob-state')
const {
  getFocusedWindow,
  getWindowState,
  registerWindow,
  removeWindow,
  setFocusedWindow
} = require('./window-manager')
const webviewHandler = require('./webview-handler')
const { installNavGuard } = require('./nav-guard')
const { getTitleBarOptions } = require('./title-bar')
const { getStartupTheme } = require('./startup-theme')

// A crashed / reloaded renderer leaves the window object alive, and sending to
// it then throws "Render frame was disposed before WebFrameMain could be
// accessed" -- which is exactly what floods the log after a renderer dies.
function safeSend (win, channel, data) {
  try {
    if (win.isDestroyed() || win.webContents.isDestroyed()) {
      return
    }
    win.webContents.send(channel, data)
  } catch (err) {
    // renderer is gone, nothing to deliver to
  }
}

exports.createWindow = async function (userConfig, { initialTab = null, bounds: requestedBounds, slot, launch, restore } = {}) {
  const previousWindow = getFocusedWindow()
  const previous = previousWindow?.getNormalBounds()
  const [{ maximized, ...bounds }, startupTheme] = await Promise.all([
    requestedBounds || (previous && slot === undefined
      ? { ...previous, x: previous.x + 24, y: previous.y + 24 }
      : getWindowSize(slot)),
    getStartupTheme(userConfig.theme)
  ])
  const { useSystemTitleBar = defaults.useSystemTitleBar } = userConfig
  // Windows always keeps the native frame (window controls overlay, see
  // title-bar.js), so the renderer must treat the frame as the system one there
  // regardless of the setting; useSystemTitleBar only decides the macOS/Linux
  // chrome.
  globalState.set('systemTitleBar', isWin || !!useSystemTitleBar)
  const win = new BrowserWindow({
    ...bounds,
    // Correct Windows frame/DPI rounding before the first visible rectangle.
    show: !isWin,
    fullscreenable: true,
    minWidth: minWindowWidth,
    minHeight: minWindowHeight,
    title: packInfo.name,
    backgroundColor: startupTheme.main,
    // frame / transparent / titleBarStyle / titleBarOverlay, per platform
    ...getTitleBarOptions(useSystemTitleBar, isWin, startupTheme),
    webPreferences: {
      // Match store.zoom's limits before the loading logo is first painted.
      zoomFactor: Number.isFinite(userConfig.zoom)
        ? Math.min(8, Math.max(0.5, userConfig.zoom))
        : 1,
      contextIsolation: true,
      nodeIntegration: false,
      enableRemoteModule: false,
      preload: resolve(__dirname, '../preload/preload.js'),
      webviewTag: true,
      devTools: !userConfig.disableDeveloperTool,
      spellcheck: false
    },
    icon: iconPath
  })
  registerWindow(win, { initialTab, secondary: !!previousWindow, slot, launch, restore })
  // Safety net: verify the window is actually visible on a connected
  // display and move it to the primary display if not.
  if (isWin) applyWindowsWindowBounds(win, bounds)
  ensureWindowVisible(win, screen)
  if (isWin) {
    // maximize() also shows a hidden window. Don't show the normal size first.
    if (maximized) win.maximize()
    else win.show()
  }
  trackWindowPlacement(win, screen)
  win.on('close', e => onClose(e, win))
  win.on('closed', () => removeWindow(win))
  // Only windows opened at startup receive an explicit slot. Minimize each
  // of those once, even if a later window has already taken focus.
  if (slot !== undefined && process.argv.includes('--autohide')) {
    win.once('ready-to-show', () => win.minimize())
  }
  // hides the traffic lights
  if (isMac) {
    win.setWindowButtonVisibility(true)
  } else if (useSystemTitleBar && !isWin) {
    // The system title bar would otherwise show Electron's default
    // Edit/View/Window/Help menu bar; hide it (its keyboard accelerators still
    // work). Windows is excluded on purpose: there the window is frameless
    // (titleBarStyle 'hidden'), RootView::SetMenu bails out for a frameless
    // window and no menu bar is ever created, so the call would be a no-op.
    win.setMenuBarVisibility(false)
  }

  win.webContents.session.setSpellCheckerDictionaryDownloadURL('https://00.00/')

  webviewHandler.init(win)

  globalState.set('startupTheme', startupTheme)

  // A backend that cannot bind its port used to leave this await pending
  // forever: window created, nothing in it, no message, app just sits there.
  // Say it out loud instead. The usual cause on Windows is the port landing in
  // a reserved/excluded range (Hyper-V, WinNAT, WSL2, Docker Desktop) or being
  // blocked by security software -- hence the -sp hint.
  try {
    await initAppServer()
  } catch (err) {
    console.error('init app server failed:', err)
    try {
      dialog.showErrorBox(
        'electerm',
        `electerm could not start its local backend service.\n\n${err?.message || err}\n\n` +
        'This is usually a port problem. On Windows a port can be reserved by ' +
        'Hyper-V/WSL2/Docker Desktop, and security software can block it too.\n\n' +
        'Try starting electerm with another port, e.g.\n' +
        'electerm.exe -sp 40975'
      )
    } catch (_) {}
    app.quit()
    return
  }
  initIpc()
  const port = isDev
    ? process.env.devPort || 5570
    : await getPort()
  const opts = `http://127.0.0.1:${port}/index.html?v=${packInfo.version}`
  // The window keeps its preload bridge across a navigation, so anything but
  // our own origin must be stopped before it loads; the origin is then reused
  // by the IPC sender check.
  globalState.set('appOrigin', installNavGuard(win, opts, shell))
  // If loading the URL fails (e.g. proxy/firewall interference), show error page
  win.webContents.once('did-fail-load', (event, errorCode, errorDescription) => {
    console.error('Failed to load app URL:', errorCode, errorDescription)
    const htmlContent = require('./error-page')(port)
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`
    win.loadURL(dataUrl)
  })
  win.loadURL(opts)
  win.webContents.once('dom-ready', () => {
    if (isDev && !userConfig.disableDeveloperTool) {
      win.webContents.openDevTools()
    }
    win.on('unmaximize', () => {
      const { width, height } = win.getBounds()
      if (width < minWindowWidth || height < minWindowHeight) {
        win.setBounds({
          x: 0,
          y: 0,
          width: minWindowWidth,
          height: minWindowHeight
        })
        win.center()
      }
    })
    // Windows only. Windows keeps a window's size in DIP across a per-monitor
    // DPI boundary and only refits *maximized* windows, so a window dragged
    // from a large monitor onto a smaller one is left hanging off the new
    // screen. `moved` fires once, when the drag settles; see
    // createDisplayRefitter for why this is not wired up on macOS.
    if (isWin) {
      win.on('moved', createDisplayRefitter(
        win,
        screen,
        minWindowWidth,
        minWindowHeight
      ))
    } else {
      win.on('resize', _.debounce(() => {
        if (!win.isDestroyed() && !win.isMaximized()) {
          getWindowState(win).oldRectangle = win.getBounds()
        }
      }, 200))
    }

    win.on('focus', () => {
      setFocusedWindow(win)
      safeSend(win, 'focused', null)
    })
    win.on('blur', () => {
      safeSend(win, 'blur', null)
    })
    // macOS only: in native fullscreen, switching between apps goes through
    // the Spaces transition, which can leave the window frame stuck at an
    // intermediate (about half height) size — no resize event follows. Check
    // (and repair) the fullscreen bounds after the transitions settle; if the
    // frame was repaired, the resize event recovers the renderer with its
    // normal logic.
    if (isMac) {
      const repairGeometry = () => repairFullScreenGeometry(win)
      win.on('focus', () => {
        if (win.isFullScreen()) {
          setTimeout(repairGeometry, 300)
          setTimeout(repairGeometry, 800)
          setTimeout(repairGeometry, 1500)
        }
      })
      win.on('enter-full-screen', () => {
        setTimeout(repairGeometry, 300)
        setTimeout(repairGeometry, 800)
        setTimeout(repairGeometry, 1500)
      })
    }
    disableShortCuts(win)
  })
  return win
}
