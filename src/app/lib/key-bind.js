/**
 * disable some default keyboard shortcuts
 */

const { isMac } = require('../common/runtime-constants')

// A focused remote desktop must receive reload combinations as ordinary
// keystrokes. The renderer suppresses the local browser action on the video.
const remoteFocus = new WeakMap()
exports.setRemoteFocus = (owner, id, active) => {
  if (active) remoteFocus.set(owner, id)
  else if (remoteFocus.get(owner) === id) remoteFocus.delete(owner)
  else return
  if (!owner.isDestroyed()) owner.setIgnoreMenuShortcuts(active)
}

exports.disableShortCuts = function (win) {
  win.webContents.on('before-input-event', (event, input) => {
    if (
      !remoteFocus.has(win.webContents) &&
      input.key.toLowerCase() === 'r' &&
      (
        (isMac && input.meta) ||
        (!isMac && input.control && input.shift)
      )
    ) {
      event.preventDefault()
    }
  })
}
