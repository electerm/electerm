/**
 * Open a .vv connection file that the operating system handed to electerm.
 *
 * Reached when electerm is registered as a handler for .vv (see
 * `fileAssociations` in src/build/init/electron-builder.json) and the user double-clicks
 * one, or runs `open -a electerm console.vv` on macOS. Windows and Linux do not
 * have this event: a file association there launches us with the path as an
 * argument instead, which src/app/lib/command-line.js picks up.
 *
 * The payload sent to the renderer is `{ vvFile }` -- deliberately the same
 * shape `initCommandLine()` returns, so the renderer needs no second entry
 * point. 'add-tab-from-command-line' already routes it to
 * addTabFromCommandLine() -> openVvFile().
 */
const { app } = require('electron')
const log = require('../common/log')
const { sendLaunch } = require('./window-manager')
const { isVvFile } = require('../common/vv-file')

/**
 * Hand a path to the renderer, or remember it until there is one that can
 * receive it.
 *
 * Before window creation, stash the path for the first renderer. Once a
 * window exists, the normal launch queue waits for its authorized document
 * to install the 'add-tab-from-command-line' listener and load the profile.
 *
 * @param {string} filePath
 * @returns {boolean} whether the path looked like a .vv file
 */
function openVvFileFromOs (filePath) {
  if (!isVvFile(filePath)) {
    log.warn('open-file for a non-.vv path, ignoring:', filePath)
    return false
  }
  sendLaunch('add-tab-from-command-line', { vvFile: filePath })
  return true
}

/**
 * Register the OS handlers. Must run before app.whenReady() -- macOS may
 * deliver 'open-file' during launch, and an event with no listener is dropped.
 */
function setupVvFileHandlers () {
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    log.info('open-file event:', filePath)
    openVvFileFromOs(filePath)
  })
}

module.exports = {
  openVvFileFromOs,
  setupVvFileHandlers
}
