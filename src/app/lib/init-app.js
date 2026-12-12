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

function initApp (langMap, config) {
  globalState.set('langMap', langMap)
  globalState.set('getLang', (lang = config.language || 'en_us') => {
    return langMap[lang].lang
  })
  globalState.set('translate', txt => {
    const config = globalState.get('config')
    if (config.language === 'en_us') {
      return capitalizeFirstLetter(
        globalState.get('getLang')()[txt] || txt
      )
    }
    return globalState.get('getLang')()[txt] || txt
  })
  const menu = buildMenu()
  Menu.setApplicationMenu(menu)
  const e = globalState.get('translate')
  // handle autohide flag
  if (process.argv.includes('--autohide')) {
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
