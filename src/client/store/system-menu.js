/**
 * system menu functions
 */

import Modal from '../components/common/modal'
import { isString } from 'lodash-es'
import getInitItem from '../common/init-setting-item'
import {
  settingMap,
  maxZoom,
  minZoom
} from '../common/constants'
import { isAIDisabled } from '../common/ai-feature'

const e = window.translate

export default {
  zoom (level = 1, plus = false, zoomOnly) {
    let nl = plus
      ? window.pre.getZoomFactor() + level
      : level
    if (nl > maxZoom) {
      nl = maxZoom
    } else if (nl < minZoom) {
      nl = minZoom
    }
    window.pre.setZoomFactor(nl)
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

  openAbout (tab) {
    const { store } = window
    store.showInfoModal = true
    if (isString(tab)) {
      store.infoModalTab = tab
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

  confirmExit (type) {
    const { store } = window
    let mod = null
    mod = Modal.confirm({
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
    window.pre.runGlobalAsync('closeApp', 'exit')
  },

  doRestart () {
    window.pre.runGlobalAsync('restart', 'restart')
  }
}
