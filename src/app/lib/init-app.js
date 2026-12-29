/**
 * after data loaded, init menu and other things
 */

const {
  Menu,
  Notification
} = require('electron')
const globalState = require('./glob-state')
const {
  packInfo
} = require('../common/runtime-constants')
const buildMenu = require('./menu')

function capitalizeFirstLetter (string) {
  return string.charAt(0).toUpperCase() + string.slice(1)
}

function menuAccelerators (menu) {
  return menu.items.flatMap(item => {
    if (item.submenu) return menuAccelerators(item.submenu)
    const shortcut = item.userAccelerator || item.accelerator
    return shortcut ? [shortcut] : []
  })
}

function initApp (lang, config) {
  const e = txt => {
    const str = lang[txt] || txt
    return config.language === 'en_us' ? capitalizeFirstLetter(str) : str
  }
  const menu = buildMenu(e)
  Menu.setApplicationMenu(menu)
  // handle autohide flag
  if (process.argv.includes('--autohide') && !globalState.get('timer')) {
    globalState.set('timer', setTimeout(() => globalState.get('win').minimize(), 500))
    if (Notification.isSupported()) {
      const notice = new Notification({
        title: `${packInfo.name} ${e('isRunning')}, ${e('press')} ${config.hotkey} ${e('toShow')}`
      })
      notice.show()
    }
  }
  // AppKit handles these before the focused renderer sees the key.
  return process.platform === 'darwin' ? menuAccelerators(menu) : []
}

module.exports = initApp
