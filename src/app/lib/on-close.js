/**
 * on close window
 */

const { dbAction } = require('./db')
const { app } = require('electron')
const log = require('../common/log')
const globalState = require('./glob-state')
const {
  getFocusedWindow,
  getWindowState,
  getWindows,
  setCloseAction
} = require('./window-manager')

exports.getExitStatus = async () => {
  const res = await dbAction('data', 'findOne', {
    _id: 'exitStatus'
  })
  return res && res.value ? res.value : ''
}

// Confirm once, before Electron starts closing individual windows.
exports.beforeQuit = function (event) {
  if (globalState.get('quitting')) return
  const win = getFocusedWindow()
  if (globalState.get('config').confirmBeforeExit && getWindowState(win)?.closeAction) {
    event.preventDefault()
    win.webContents.send('confirm-exit', 'quit')
    return
  }
  globalState.set('quitting', true)
}

exports.onClose = async function (e, win) {
  const config = globalState.get('config')
  const quitting = globalState.get('quitting')
  const state = getWindowState(win)
  const closeAction = state?.closeAction
  // Until the destination accepts the tab, closing it just cancels the
  // handoff. Its login screen has no exit confirmation listener.
  if (!quitting && config.confirmBeforeExit && closeAction && !state.initialTab) {
    win.webContents.send('confirm-exit', closeAction)
    setCloseAction(win, '')
    return e.preventDefault()
  }
  if (getWindows().length > 1 && !quitting) {
    log.debug('Closing window')
    return
  }
  // The first window may close while its backend is still binding the port.
  const childPid = globalState.get('childPid')
  if (childPid) {
    log.debug('Closing app')
    try {
      process.kill(childPid)
    } catch (err) {
      // A failed backend can exit before its exit event reaches main.
      if (err.code !== 'ESRCH') throw err
    }
    globalState.set('childPid', null)
    globalState.set('serverInited', false)
    process.on('uncaughtException', function () {
      const childPid = globalState.get('childPid')
      childPid && process.kill(childPid)
      process.exit(0)
    })
    log.debug('Child process killed')
  }
  if (!quitting) {
    app.quit()
  }
}
