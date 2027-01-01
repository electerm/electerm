const {
  app
} = require('electron')
const {
  packInfo
} = require('../common/runtime-constants')
const { initCommandLine, configureMcpLaunch, exitWithMcpError, withoutMcpLaunchArgs, secondInstanceCommandLine } = require('./command-line')
const globalState = require('./glob-state')
const {
  setupDeepLinkHandlers
} = require('./deep-link')
const { setupVvFileHandlers, openVvFileFromOs } = require('./vv-file-open')
const { handleSingleInstance, forwardSecondInstance } = require('./single-instance')
const { setupCrashReporter, setupCommandLineSwitches } = require('./crash-reporter')
const { registerWidgetScheme, initWidgetProtocol } = require('../widgets/protocol')

setupCrashReporter()
// electerm-widget://<id>/ — the scheme a user widget's own UI is served from.
// Privileged-scheme registration only takes effect before the app is ready.
registerWidgetScheme()

exports.createApp = async function () {
  app.setName(packInfo.name)
  // Set desktop name so Linux taskbars (e.g. UOS/Deepin dde-dock) can match
  // the window to the .desktop file embedded in the AppImage.
  if (process.platform === 'linux' && app.setDesktopName) {
    app.setDesktopName(packInfo.name)
  }
  setupCommandLineSwitches()

  const progs = initCommandLine()
  const opts = progs?.options
  if (opts?.mcpConfigFile !== undefined && !opts.mcp) {
    exitWithMcpError('--mcp-config-file requires --mcp')
    return app
  }
  globalState.set('serverPort', opts?.serverPort)

  // Setup deep link handlers (open-url for macOS, etc.)
  setupDeepLinkHandlers()
  // .vv files handed over by the OS. Before whenReady(): macOS can deliver
  // 'open-file' during launch, and an event with no listener is dropped.
  setupVvFileHandlers()
  // Acquire ownership before even loading the DB adapters. Opening NeDB
  // in a second process can compact files owned by the running instance.
  const launches = []
  let started = false
  function routeLaunch (launch) {
    if (launch?.options?.mcp) return
    if (!started) return launches.push(launch)
    if (launch?.options?.newWindow) {
      createWindow(globalState.get('config'), { launch }).catch(console.error)
    } else if (launch?.vvFile) {
      openVvFileFromOs(launch.vvFile)
    } else {
      forwardSecondInstance(launch)
    }
  }

  app.on('second-instance', (event, commandLine, cwd, additionalData) => {
    if (withoutMcpLaunchArgs(commandLine).length !== commandLine.length) return
    routeLaunch(secondInstanceCommandLine(commandLine, cwd, additionalData))
  })
  if (!await handleSingleInstance(progs, routeLaunch)) {
    if (opts?.mcp) {
      console.error('--mcp requires a fresh launch. Quit the running Electerm instance first.')
    }
    // This process owns no windows or data. After forwarding to the owner,
    // a normal quit can leave Electron 22 running in the macOS event loop.
    app.exit(opts?.mcp ? 1 : 0)
    return app
  }

  // Start the external certificate command only in the profile owner.
  if (process.platform === 'darwin' || process.platform === 'win32') {
    require('../server/child-process').loadSystemCAs(process.env)
  }
  const { createWindow } = require('./create-window')
  const { waitForWindowWrites, rememberOpenWindows } = require('./window-control')
  const { getDbConfig } = require('./get-config')
  app.on('will-quit', event => waitForWindowWrites(event, require('./ipc').pendingProfileWrites()))
  app.on('before-quit', event => {
    require('./on-close').beforeQuit(event)
    // The restore preference may still be in the save queue. Capture
    // live slots now and consult the committed preference on startup.
    if (!event.defaultPrevented) rememberOpenWindows()
  })
  configureMcpLaunch()
  const opening = app.whenReady().then(async () => {
    const startup = await getDbConfig()
    initWidgetProtocol()
    const saved = startup.restoreSessionOnStart && await require('./last-state').get('openWindowSlots')
    const slots = Array.isArray(saved)
      ? [...new Set(saved.filter(slot => Number.isSafeInteger(slot) && slot >= 0))]
      : []
    if (Array.isArray(saved) && !slots.length) {
      if (!await createWindow(startup, { slot: 0, restore: false })) return
    } else {
      for (const slot of slots.length ? slots : [0]) {
        if (!await createWindow(startup, { slot })) return
      }
    }
    started = true
    launches.splice(0).forEach(routeLaunch)
  })
  app.on('activate', () => {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (started && globalState.get('win') === null) {
      createWindow(globalState.get('config'))
    }
  })
  // Let the entry point report a failed native window and exit even when
  // the backend has already started and no window can run onClose.
  await opening
  return app
}
