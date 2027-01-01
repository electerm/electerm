import { pick } from 'lodash-es'
import { webdavOrigin } from '../common/webdav-origin.ts'
import { syncTypes, syncDataMaps, type SyncType } from '../common/constants'
import type { StoreConfig, SyncSettings } from '../types/platform'

type SyncGroup = keyof typeof syncDataMaps

export default {
  getSyncToken (type: SyncType) {
    const settings = window.store.config.syncSetting
    if (type === syncTypes.custom || type === syncTypes.cloud) {
      const fields = [settings?.[`${type}AccessToken`], settings?.[`${type}ApiUrl`]]
      if (type === syncTypes.custom) {
        fields.push(settings?.customGistId)
      }
      return fields.join('####')
    }
    if (type === syncTypes.webdav) {
      // WebDAV token format: serverUrl####username####password####skipVerify
      const serverUrl = settings?.webdavServerUrl
      const boundOrigin = settings?.webdavAuthOrigin
      if (boundOrigin && boundOrigin !== webdavOrigin(serverUrl)) return ''
      const username = settings?.webdavUsername
      const password = settings?.webdavPassword
      const skipVerify = settings?.webdavSkipVerify || false
      return [serverUrl, username, password, skipVerify].join('####')
    }
    return settings?.[`${type}AccessToken`]
  },

  getSyncPassword (type: SyncType) {
    return window.store.config.syncSetting?.[`${type}SyncPassword`]
  },

  getSyncGistId (type: SyncType) {
    return window.store.config.syncSetting?.[`${type}GistId`]
  },

  getSyncProxy (type: SyncType) {
    return window.store.config.syncSetting?.[`${type}Proxy`]
  },

  async handleClearSyncSetting () {
    const { store } = window
    const { syncType } = store
    const syncSetting = { ...store.config.syncSetting }
    for (const key of Object.keys(syncSetting) as (keyof SyncSettings)[]) {
      if (key.startsWith(syncType)) delete syncSetting[key]
    }
    store.setConfig({ syncSetting })
  },

  onChangeEncrypt (v: boolean) {
    window.store.updateSyncSetting({
      syncEncrypt: v
    })
  },

  handleAutoSync (v: boolean) {
    const { store } = window
    store.updateSyncSetting({
      autoSync: v
    })
  },

  getSyncGroups (all = false): string[] {
    const { dataSyncSelected } = window.store.config
    if (all || dataSyncSelected === undefined || dataSyncSelected === 'all') return Object.keys(syncDataMaps)
    // Never widen a malformed saved selection to every table.
    if (typeof dataSyncSelected !== 'string' || !dataSyncSelected) return []
    return dataSyncSelected.split(',')
  },

  toggleDataSyncSelected (key: SyncGroup) {
    const { store } = window
    let arr = store.getSyncGroups()
    if (arr.includes(key)) {
      arr = arr.filter(d => d !== key)
    } else {
      arr.push(key)
    }
    store.setConfig({
      dataSyncSelected: arr.join(',')
    })
  },

  getDataSyncNames (all?: boolean) {
    const keys = window.store.getSyncGroups(all)
    const names = keys
      .filter((key): key is Exclude<SyncGroup, 'settings'> => key !== 'settings' && Object.hasOwn(syncDataMaps, key))
      .flatMap(key => syncDataMaps[key])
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
    ] as const satisfies readonly (keyof StoreConfig)[]
    return pick(store.config, configSyncKeys)
  }
}
