/**
 * setting modal
 */

import { upgradeSshBookmark } from '../common/ssh-auth-fields.js'
import message from '../components/common/message'
import copy from 'json-deep-copy'
import {
  settingMap,
  settingCommonId,
  settingRemoteId,
  settingSyncId,
  modals
} from '../common/constants'
import getInitItem from '../common/init-setting-item'
import newTerm from '../common/new-terminal'
import settingList from '../common/setting-list'
import { requireTermOfUse } from '../common/term-of-use'

const e = window.translate

export default Store => {
  // A catalog lookup or other host check can outlive the editor. Order writes
  // here so gallery selections and imports also supersede older pending edits.
  let revision = 0
  const lastCommit = new Map()

  function recordConfigWrite (conf, version = ++revision) {
    for (const key of Object.keys(conf)) lastCommit.set(key, version)
  }

  Store.prototype.cancelPendingConfigChanges = function (defaults) {
    recordConfigWrite(defaults)
  }

  Store.prototype.prepareConfigPatch = function (patch) {
    const version = ++revision
    const isCurrent = key => (lastCommit.get(key) || 0) <= version
    function commit () {
      const current = {}
      for (const [key, value] of Object.entries(patch)) {
        if (isCurrent(key)) current[key] = value
      }
      if (Object.keys(current).length) window.store.setConfig(current, version)
      return current
    }
    return { commit, isCurrent }
  }

  Store.prototype.setConfig = function (conf, version) {
    const { store } = window
    const previousTheme = store._config.theme
    recordConfigWrite(conf, version)
    Object.assign(
      store._config,
      copy(conf)
    )
    // A sync or import can select a scheme before the picker has opened.
    if (previousTheme !== store._config.theme) store.loadActiveItermTheme().catch(store.onError)
  }
  Store.prototype.setSftpSortSetting = function (conf) {
    Object.assign(
      window.store.sftpSortSetting,
      conf
    )
  }

  Store.prototype.openBookmarkEdit = function (item) {
    const { store } = window
    store.storeAssign({
      settingTab: settingMap.bookmarks
    })
    store.setSettingItem(item)
    store.openSettingModal()
    store.settingMobileView = 'content'
  }

  Store.prototype.handleOpenQuickCommandsSetting = function () {
    const { store } = window
    store.storeAssign({
      settingTab: settingMap.quickCommands
    })
    store.setSettingItem(getInitItem([], settingMap.quickCommands))
    store.openSettingModal()
  }

  Store.prototype.onSelectHistory = function (tab) {
    const { store } = window
    store.addTab({
      ...upgradeSshBookmark(copy(tab)),
      ...newTerm(true, true),
      batch: window.openTabBatch ?? store.currentLayoutBatch
    })
    delete window.openTabBatch
  }

  Store.prototype.onSelectBookmark = function (id, batch, sshSftpSplitView) {
    const { store } = window
    const bookmarks = store.bookmarks
    const item = copy(
      bookmarks.find(it => it.id === id)
    )
    if (!item) {
      return
    }
    const tabId = store.addTab({
      ...item,
      from: 'bookmarks',
      srcId: item.id,
      ...newTerm(true, true),
      ...(sshSftpSplitView !== undefined && { sshSftpSplitView }),
      batch: batch ?? window.openTabBatch ?? store.currentLayoutBatch
    })

    delete window.openTabBatch
    return tabId
  }

  Store.prototype.openSetting = function () {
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
  }

  Store.prototype.openRemoteHost = function (toggle = true) {
    const { store } = window
    if (window.et.isWebApp) return
    if (store.showModal === modals.setting && store.settingItem.id === settingRemoteId) {
      if (toggle) store.hideSettingModal()
      return
    }
    store.settingTab = settingMap.setting
    store.setSettingItem(settingList().find(item => item.id === settingRemoteId))
    store.openSettingModal()
    store.settingMobileView = 'content'
  }

  Store.prototype.openSettingSync = function () {
    const { store } = window
    if (
      store.settingTab === settingMap.setting &&
      store.settingItem.id === settingList()[0].id &&
      store.showModal === modals.setting
    ) {
      return store.hideSettingModal()
    }
    requireTermOfUse('sync', () => {
      store.storeAssign({
        settingTab: settingMap.setting
      })
      store.setSettingItem(settingList().find(d => d.id === settingSyncId))
      store.openSettingModal()
      // on mobile, jump straight to the sync form instead of the menu list
      if (store.isMobile) {
        store.settingMobileView = 'content'
      }
    })
  }

  Store.prototype.openTerminalThemes = function () {
    const { store } = window
    if (
      store.settingTab === settingMap.terminalThemes &&
      store.showModal === modals.setting
    ) {
      return store.hideSettingModal()
    }
    store.handleChangeSettingTab(settingMap.terminalThemes)
    store.openSettingModal()
  }

  Store.prototype.openTriggers = function () {
    const { store } = window
    store.storeAssign({
      settingTab: settingMap.triggers
    })
    store.setSettingItem({ id: '', name: settingMap.triggers })
    store.openSettingModal()
  }

  Store.prototype.openSettingModal = function () {
    const { store } = window
    if (store.isSecondInstance) {
      return message.warning(
        e('sencondInstanceTip')
      )
    }
    store.showModal = modals.setting
    // mobile always lands on the left col menu first
    store.settingMobileView = 'menu'
  }

  Store.prototype.backToSettingMenu = function () {
    window.store.settingMobileView = 'menu'
  }

  Store.prototype.hideSettingModal = function () {
    const { store } = window
    store.showModal = modals.hide
    store.setSettingItem({})
    // reset so a later open starts from the menu on mobile
    store.settingMobileView = 'menu'
  }

  // An early opening of the font picker shares the background scan.
  let fontList
  Store.prototype.loadFontList = function () {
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
  }

  Store.prototype.handleChangeSettingTab = function (settingTab) {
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
