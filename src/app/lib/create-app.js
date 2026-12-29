const {
  app
} = require('electron')
const { createWindow } = require('./create-window')
const { waitForWindowPlacement } = require('./window-control')
const {
  isWin,
  packInfo
} = require('../common/runtime-constants')
const { initCommandLine, configureMcpLaunch, exitWithMcpError, withoutMcpLaunchArgs, secondInstanceCommandLine } = require('./command-line')
const globalState = require('./glob-state')
const { getUserConfigNoEnc, getDbConfig } = require('./get-config')
const {
  setupDeepLinkHandlers
} = require('./deep-link')
const { setupVvFileHandlers, openVvFileFromOs } = require('./vv-file-open')
const { handleSingleInstance, forwardSecondInstance } = require('./single-instance')
const { setupCrashReporter, setupCommandLineSwitches } = require('./crash-reporter')
const { registerWidgetScheme, initWidgetProtocol } = require('../widgets/protocol')

let conf = {}

setupCrashReporter()
// electerm-widget://<id>/ — the scheme a user widget's own UI is served from.
// Privileged-scheme registration only takes effect before the app is ready.
registerWidgetScheme()

exports.createApp = async function () {
  app.setName(packInfo.name)
  if (isWin) app.on('will-quit', waitForWindowPlacement)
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

  const { allowMultiInstance = false } = await getUserConfigNoEnc()

  // Setup deep link handlers (open-url for macOS, etc.)
  setupDeepLinkHandlers()
  // .vv files handed over by the OS. Before whenReady(): macOS can deliver
  // 'open-file' during launch, and an event with no listener is dropped.
  setupVvFileHandlers()
  // Only request single instance lock if multi-instance is not allowed
  if (!allowMultiInstance) {
    // Use socket-based single instance lock for compatibility with Electron 22
    // where additionalData doesn't work in the second-instance event
    const isPrimaryInstance = await handleSingleInstance(progs)

    if (!isPrimaryInstance) {
      if (opts?.mcp) {
        console.error('--mcp requires a fresh launch. Quit the running Electerm instance first.')
        app.exit(1)
        return app
      }
      app.quit()
      return app
    }
  }

  app.on('before-quit', event => require('./on-close').beforeQuit(event))
  app.on('second-instance', (event, commandLine, cwd, additionalData) => {
    if (withoutMcpLaunchArgs(commandLine).length !== commandLine.length) return
    const newWindowFlag = commandLine.includes('--new-window')
    if (newWindowFlag) {
      createWindow(conf)
      return
    }
    // A .vv handed to an ALREADY RUNNING electerm. Windows has no 'open-file'
    // event: the association launches a second process with the path in argv,
    // which arrives here. Without this the file is silently dropped and the
    // window just comes to the front -- which is what a user double-clicking a
    // .vv in the Proxmox UI sees as "it does not work".
    //
    // The socket path above (single-instance.js) already forwards the same
    // payload; this is the fallback for when only Electron's own lock fired.
    const launch = secondInstanceCommandLine(commandLine, cwd, additionalData)
    if (launch?.vvFile) {
      openVvFileFromOs(launch.vvFile)
      return
    }
    forwardSecondInstance(launch)
  })
  configureMcpLaunch(allowMultiInstance)
  app.whenReady().then(async () => {
    conf = await getDbConfig()
    initWidgetProtocol()
    createWindow(conf)
  })
  app.on('activate', () => {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (globalState.get('win') === null) {
      createWindow(conf)
    }
  })
  return app
}
