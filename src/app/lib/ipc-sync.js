/**
 * ipc main
 */

const {
  shell,
  clipboard
} = require('electron')
const log = require('../common/log')
const constants = require('../common/runtime-constants')
const globalState = require('./glob-state')
const { transferKeys } = require('../common/constants')
const os = require('os')
const {
  isTest
} = require('../common/app-props')
const {
  getScreenSize
} = require('./window-control')
const _ = require('./lodash.js')
const { requiresPassword } = require('./auth')
const { getStorageKey } = require('./storage-key')
const { openInBrowser } = require('./nav-guard')
const widgetLoader = require('../widgets/load-widget')

const isMaximized = () => {
  const win = globalState.get('win')
  if (constants.isWin) return win.isMaximized()
  const {
    width: widthMax,
    height: heightMax,
    x: sx,
    y: sy
  } = getScreenSize()
  const { width, height, x, y } = win.getBounds()
  return widthMax === width &&
    heightMax === height &&
    x === sx &&
    y === sy
}

module.exports = {
  getStorageKey,
  nodePtyCheck: () => {
    try {
      return !!require('node-pty')
    } catch (err) {
      log.error('Failed to load node-pty:', err)
      return false
    }
  },
  // the title bar the window was created with - a changed setting only applies after restart
  isSystemTitleBar: () => !!globalState.get('systemTitleBar'),
  // The css of every running widget, derived from the instances (nothing is
  // stored), so a renderer that just loaded can rebuild it without waiting for
  // a widget to re-apply (client/common/widget-style-host.js).
  getWidgetStyles: () => widgetLoader.runningCss(),
  getWidgetAssetInstances: () => widgetLoader.widgetAssetInstances(),
  readClipboard: () => {
    return clipboard.readText()
  },
  // Decide whether xterm should keep Alt+V without decoding the image here.
  hasClipboardImage: () => clipboard.availableFormats
    ? clipboard.availableFormats().some(type => type.startsWith('image/'))
    : clipboard.has('image/png'),
  writeClipboard: str => {
    clipboard.writeText(str)
  },
  resolve: (...args) => require('path').resolve(...args),
  join: (...args) => require('path').join(...args),
  basename: (...args) => require('path').basename(...args),
  showItemInFolder: (href) => {
    shell.showItemInFolder(href)
  },
  openExternal: (url) => {
    openInBrowser(shell, url)
  },
  getArgs: () => {
    return globalState.get('rawArgs')
  },
  shouldAuth: requiresPassword,
  getLoadTime: () => {
    return globalState.get('loadTime')
      ? { loadTime: globalState.get('loadTime') }
      : { initTime: globalState.get('initTime') }
  },
  setLoadTime: (loadTime) => {
    globalState.set('loadTime', loadTime)
  },
  getInitTime: () => {
    return globalState.get('initTime')
  },
  isMaximized,
  isSecondInstance: () => {
    return isTest ? false : globalState.get('isSecondInstance')
  },
  osInfo: () => {
    return Object.keys(os).map((k, i) => {
      const vf = os[k]
      if (!_.isFunction(vf)) {
        return null
      }
      let v
      try {
        v = vf()
      } catch (e) {
        return null
      }
      if (!v) {
        return null
      }
      v = JSON.stringify(v, null, 2)
      return { k, v }
    }).filter(d => d)
  },
  getStartupTheme: () => {
    // Reuse the window colors once. On reload the user may have edited or
    // switched themes, so resolve the current selection again.
    const initial = globalState.get('startupTheme')
    globalState.set('startupTheme', null)
    return initial || require('./startup-theme').getStartupTheme(globalState.get('config').theme)
  },
  getInitLocale: () => {
    const config = globalState.get('config')
    const langMap = globalState.get('langMap')
    return {
      language: config?.language || 'en_us',
      langMap: langMap || {}
    }
  },
  getConstants: () => {
    return {
      sep: require('path').sep,
      ...constants,
      versions: JSON.stringify(process.versions),
      transferKeys,
      fsFunctions: [
        'run',
        'runWinCmd',
        'access',
        'statAsync',
        'lstatAsync',
        'cp',
        'mv',
        'mkdir',
        'touch',
        'chmod',
        'rename',
        'unlink',
        'rmrf',
        'readdirAsync',
        'readdirStatAsync',
        'readFile',
        'readFileAsBase64',
        'writeFile',
        'openFile',
        'readCustom',
        'exists',
        'readdir',
        'mkdir',
        'realpath',
        'statCustom',
        'openCustom',
        'closeCustom',
        'writeCustom',
        'publishFile',
        'getFolderSize',
        // generate an ssh key pair on the machine the server runs on
        'generateSshKeyPair',
        // fetch a bookmark icon into <data dir>/icons
        'saveIconFromUrl'
      ]
    }
  }
}
