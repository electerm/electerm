/**
 * system menu functions
 */

import Modal from '../components/common/modal'
import { isString } from 'lodash-es'
import getInitItem from '../common/init-setting-item'
import {
  infoTabs,
  settingMap,
  maxZoom,
  minZoom
} from '../common/constants'
import { isAIDisabled } from '../common/ai-feature'
import * as appWindow from '../services/window.ts'

const e = window.translate

export default {
  zoom (level = 1, plus = false, zoomOnly?: boolean) {
    let nl = plus
      ? appWindow.getZoomFactor() + level
      : level
    if (nl > maxZoom) {
      nl = maxZoom
    } else if (nl < minZoom) {
      nl = minZoom
    }
    appWindow.setZoomFactor(nl)
    if (zoomOnly) {
      return
    }
    window.store.updateConfig({
      zoom: nl
    })
  },

  onZoomIn () {
    window.store.zoom(0.25, true)
  },

  onZoomout () {
    window.store.zoom(-0.25, true)
  },

  onZoomReset () {
    window.store.zoom()
  },

  // The sidebar and native menu also pass this method directly as an event handler.
  openAbout (tab?: unknown) {
    const { store } = window
    store.showInfoModal = true
    if (isString(tab)) {
      const active = Object.values(infoTabs).find(value => value === tab)
      if (active) store.infoModalTab = active
    }
  },

  onNewSsh () {
    const { store } = window
    store.storeAssign({
      settingTab: settingMap.bookmarks
    })
    store.setSettingItem(getInitItem([], settingMap.bookmarks))
    store.openSettingModal()
    // on mobile, jump straight to the new bookmark form instead of the menu
    store.settingMobileView = 'content'
  },

  onNewSshAI () {
    const { store } = window
    if (isAIDisabled()) {
      return
    }
    window.et.openBookmarkWithAIMode = true
    store.onNewSsh()
  },

  confirmExit () {
    const { store } = window
    const mod = Modal.confirm({
      onCancel: () => mod.destroy(),
      onOk: store.doExit,
      title: e('quit'),
      okText: e('ok'),
      cancelText: e('cancel'),
      content: ''
    })
  },

  exit () {
    window.exitFunction = 'doExit'
    window.store.doExit()
  },

  restart () {
    window.exitFunction = 'doRestart'
    window.store.doRestart()
  },

  doExit () {
    appWindow.requestExit()
  },

  doRestart () {
    appWindow.restart()
  }
}
