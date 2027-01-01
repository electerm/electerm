import { get, pick } from 'lodash-es'
import { webdavOrigin } from '../common/webdav-origin.js'
import { syncTypes, syncDataMaps } from '../common/constants'

export default {
  getSyncToken (type) {
    if (type === syncTypes.custom || type === syncTypes.cloud) {
      const arr = ['AccessToken', 'ApiUrl']
      if (type === syncTypes.custom) {
        arr.push('GistId')
      }
      return arr.map(
        p => {
          return get(window.store.config, 'syncSetting.' + type + p)
        }
      ).join('####')
    }
    if (type === syncTypes.webdav) {
      // WebDAV token format: serverUrl####username####password####skipVerify
      const serverUrl = get(window.store.config, 'syncSetting.webdavServerUrl')
      const boundOrigin = window.store.config.syncSetting?.webdavAuthOrigin
      if (boundOrigin && boundOrigin !== webdavOrigin(serverUrl)) return ''
      const username = get(window.store.config, 'syncSetting.webdavUsername')
      const password = get(window.store.config, 'syncSetting.webdavPassword')
      const skipVerify = get(window.store.config, 'syncSetting.webdavSkipVerify') || false
      return [serverUrl, username, password, skipVerify].join('####')
    }
    return get(window.store.config, 'syncSetting.' + type + 'AccessToken')
  },

  getSyncPassword (type) {
    return get(window.store.config, 'syncSetting.' + type + 'SyncPassword')
  },

  getSyncGistId (type) {
    return get(window.store.config, 'syncSetting.' + type + 'GistId')
  },

  getSyncProxy (type) {
    return get(window.store.config, 'syncSetting.' + type + 'Proxy')
  },

  async handleClearSyncSetting () {
    const { store } = window
    const currentSyncType = store.syncType
    const currentSettings = store.config.syncSetting || {}
    // Create a new object without the current sync type's settings
    const updatedSettings = Object.keys(currentSettings).reduce((acc, key) => {
      if (!key.startsWith(currentSyncType)) {
        acc[key] = currentSettings[key]
      }
      return acc
    }, {})
    store.setConfig({
      syncSetting: updatedSettings
    })
  },

  onChangeEncrypt (v) {
    window.store.updateSyncSetting({
      syncEncrypt: v
    })
  },

  handleAutoSync (v) {
    const { store } = window
    store.updateSyncSetting({
      autoSync: v
    })
  },

  toggleDataSyncSelected (key) {
    const { store } = window
    const {
      dataSyncSelected = 'all'
    } = store.config
    let arr = dataSyncSelected && dataSyncSelected !== 'all'
      ? dataSyncSelected.split(',')
      : Object.keys(syncDataMaps)
    if (arr.includes(key)) {
      arr = arr.filter(d => d !== key)
    } else {
      arr.push(key)
    }
    store.setConfig({
      dataSyncSelected: arr.join(',')
    })
  },

  getDataSyncNames (all) {
    const { store } = window
    const {
      dataSyncSelected = 'all'
    } = store.config
    const syncAll = all || dataSyncSelected === 'all'
    const keys = syncAll
      ? Object.keys(syncDataMaps)
      : dataSyncSelected.split(',')
    const names = keys
      .filter(d => d !== 'settings')
      .flatMap(d => syncDataMaps[d] || [])
    const syncConfig = keys.includes('settings')
    return {
      names,
      syncConfig
    }
  },

  getSyncConfig () {
    const { store } = window
    const configSyncKeys = [
      'keepaliveInterval',
      'rightClickSelectsWord',
      'mouseEventsRequireAlt',
      'rightClickBehavior',
      'tabDoubleClickAction',
      'tabSwitchingOrder',
      'ctrlOrMetaOpenTerminalLink',
      'hotkey',
      'sshReadyTimeout',
      'scrollback',
      'scrollOnEraseInDisplay',
      'fontSize',
      'execWindows',
      'execMac',
      'execLinux',
      'execWindowsArgs',
      'execMacArgs',
      'execLinuxArgs',
      'disableSshHistory',
      'disableTransferHistory',
      'terminalType',
      'keepaliveCountMax',
      'saveTerminalLogToFile',
      'checkUpdateOnStart',
      'cursorBlink',
      'cursorStyle',
      'terminalWordSeparator',
      'confirmBeforeExit',
      'confirmBeforeCloseTab',
      'autoRefreshWhenSwitchToSftp',
      'addTimeStampToTermLog',
      'showHiddenFilesOnSftpStart',
      'moveLocalFilesToTrash',
      'sftpFileSizeUnit',
      'terminalInfos',
      'remoteMonitorBarEnabled',
      'remoteMonitorBarItems',
      'filePropsEnabled',
      'hideIP',
      'terminalTimeout',
      'theme',
      'language',
      'copyWhenSelect',
      'customCss',
      'dataSyncSelected',
      'activeAIConfigId',
      'disableDeveloperTool',
      'terminalBackgroundText',
      'terminalBackgroundTextSize',
      'terminalBackgroundTextColor',
      'terminalBackgroundTextFontFamily'
    ]
    return pick(store.config, configSyncKeys)
  }
}
