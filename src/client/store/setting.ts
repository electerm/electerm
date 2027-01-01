/**
 * setting modal
 */

import { upgradeSshBookmark } from '../common/ssh-auth-fields.ts'
import message from '../components/common/message'
import copy from 'json-deep-copy'
import {
  settingMap,
  settingCommonId,
  settingRemoteId,
  settingSyncId,
  modals
} from '../common/constants/settings.ts'
import getInitItem from '../common/init-setting-item.ts'
import generate from '../common/id-with-stamp.ts'
import { tabFromBookmark, tabFromConnection } from '../models/tab.ts'
import settingList from '../common/setting-list.ts'
import { requireTermOfUse } from '../common/term-of-use'
import type { SettingName } from '../common/db-names'
import type { Bookmark, BookmarkId, StoreState, StoreTab } from './init-state'

type ConfigPatch = StoreState['_config']
type SettingTab = Exclude<SettingName, 'bookmarkGroups' | 'addressBookmarks'>

const e = window.translate

export default function createSettingMethods () {
  // A catalog lookup or other host check can outlive the editor. Order writes
  // here so gallery selections and imports also supersede older pending edits.
  let revision = 0
  const lastCommit = new Map<string, number>()

  function recordConfigWrite (conf: ConfigPatch, version = ++revision) {
    for (const key of Object.keys(conf)) lastCommit.set(key, version)
  }

  // An early opening of the font picker shares the background scan.
  let fontList: Promise<string[]> | null = null

  return {
    cancelPendingConfigChanges (defaults: ConfigPatch) {
      recordConfigWrite(defaults)
    },

    prepareConfigPatch (patch: ConfigPatch) {
      const version = ++revision
      const isCurrent = (key: keyof ConfigPatch) => (lastCommit.get(key) || 0) <= version
      function commit () {
        const current: ConfigPatch = { ...patch }
        for (const key of Object.keys(current) as (keyof ConfigPatch)[]) {
          if (!isCurrent(key)) delete current[key]
        }
        if (Object.keys(current).length) window.store.setConfig(current, version)
        return current
      }
      return { commit, isCurrent }
    },

    setConfig (conf: ConfigPatch, version?: number) {
      const { store } = window
      const previousTheme = store._config.theme
      recordConfigWrite(conf, version)
      Object.assign(
        store._config,
        copy(conf)
      )
      // A sync or import can select a scheme before the picker has opened.
      if (previousTheme !== store._config.theme) store.loadActiveItermTheme().catch(store.onError)
    },

    setSftpSortSetting (conf: Partial<StoreState['sftpSortSetting']>) {
      Object.assign(
        window.store.sftpSortSetting,
        conf
      )
    },

    openBookmarkEdit (item: Bookmark) {
      const { store } = window
      store.storeAssign({
        settingTab: settingMap.bookmarks
      })
      store.setSettingItem(item)
      store.openSettingModal()
      store.settingMobileView = 'content'
    },

    handleOpenQuickCommandsSetting () {
      const { store } = window
      store.storeAssign({
        settingTab: settingMap.quickCommands
      })
      store.setSettingItem(getInitItem([], settingMap.quickCommands))
      store.openSettingModal()
    },

    onSelectHistory (tab: Partial<StoreTab>) {
      const { store } = window
      const history: Partial<StoreTab> = copy(tab)
      const next = tabFromConnection(upgradeSshBookmark(history), generate())
      next.batch = window.openTabBatch ?? store.currentLayoutBatch
      store.addTab(next)
      delete window.openTabBatch
    },

    onSelectBookmark (id: BookmarkId, batch?: number, sshSftpSplitView?: boolean): string | undefined {
      const { store } = window
      const item = store.bookmarks.find(it => it.id === id)
      if (!item) {
        return
      }
      const tabId = store.addTab(tabFromBookmark(item, generate(), {
        sshSftpSplitView,
        batch: batch ?? window.openTabBatch ?? store.currentLayoutBatch
      }))

      delete window.openTabBatch
      return tabId
    },

    openSetting () {
      const { store } = window
      if (
        store.settingTab === settingMap.setting &&
        store.settingItem.id === settingCommonId &&
        store.showModal === modals.setting
      ) {
        return store.hideSettingModal()
      }
      store.settingTab = settingMap.setting
      store.setSettingItem(getInitItem([], settingMap.setting))
      store.openSettingModal()
    },

    openRemoteHost (toggle = true) {
      const { store } = window
      if (window.et.isWebApp) return
      if (store.showModal === modals.setting && store.settingItem.id === settingRemoteId) {
        if (toggle) store.hideSettingModal()
        return
      }
      const item = settingList().find(item => item.id === settingRemoteId)
      if (!item) return
      store.settingTab = settingMap.setting
      store.setSettingItem(item)
      store.openSettingModal()
      store.settingMobileView = 'content'
    },

    openSettingSync () {
      const { store } = window
      if (
        store.settingTab === settingMap.setting &&
        store.settingItem.id === settingList()[0].id &&
        store.showModal === modals.setting
      ) {
        return store.hideSettingModal()
      }
      requireTermOfUse('sync', () => {
        const item = settingList().find(d => d.id === settingSyncId)
        if (!item) return
        store.storeAssign({
          settingTab: settingMap.setting
        })
        store.setSettingItem(item)
        store.openSettingModal()
        // Direct links open the editor at every single-column width.
        store.settingMobileView = 'content'
      })
    },

    openTerminalThemes () {
      const { store } = window
      if (
        store.settingTab === settingMap.terminalThemes &&
        store.showModal === modals.setting
      ) {
        return store.hideSettingModal()
      }
      store.handleChangeSettingTab(settingMap.terminalThemes)
      store.openSettingModal()
    },

    openTriggers () {
      const { store } = window
      store.storeAssign({
        settingTab: settingMap.triggers
      })
      store.setSettingItem({ id: '', name: settingMap.triggers })
      store.openSettingModal()
    },

    openSettingModal () {
      const { store } = window
      if (store.isSecondInstance) {
        return message.warning(
          e('sencondInstanceTip')
        )
      }
      store.showModal = modals.setting
      // mobile always lands on the left col menu first
      store.settingMobileView = 'menu'
      return undefined
    },

    backToSettingMenu () {
      window.store.settingMobileView = 'menu'
    },

    hideSettingModal () {
      const { store } = window
      store.showModal = modals.hide
      store.setSettingItem({})
      // reset so a later open starts from the menu on mobile
      store.settingMobileView = 'menu'
    },

    loadFontList () {
      if (!fontList) {
        fontList = window.pre.runGlobalAsync('loadFontList')
          .then(fonts => {
            window.et.fonts = fonts
            return fonts
          })
          .catch(err => {
            fontList = null
            console.log('loadFontList error', err)
            return []
          })
      }
      return fontList
    },

    handleChangeSettingTab (settingTab: SettingTab) {
      const { store } = window
      if (settingTab === settingMap.aiConfigs) {
        return store.toggleAIConfig(false)
      }
      const arr = store.getItems(settingTab)
      const item = getInitItem(arr, settingTab)
      store.storeAssign({
        settingTab
      })
      store.setSettingItem(item)
      // a new tab means a new menu to pick from on mobile
      store.settingMobileView = 'menu'
    }
  }
}
