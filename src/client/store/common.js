import handleError from '../common/error-handler'
import Modal from '../components/common/modal'
import { debounce } from 'lodash-es'
import { mobileBreakpoint, splitMap } from '../common/constants/layout.js'
import { settingSyncId } from '../common/constants/settings.js'
import { refs, refsStatic } from '../components/common/ref'
import { requireTermOfUse } from '../common/term-of-use'

const e = window.translate
const { assign } = Object

export default {
  storeAssign (updates) {
    assign(window.store, updates)
  },

  onError (e) {
    handleError(e)
  },

  updateConfig (ext) {
    window.store.setConfig(ext)
  },

  /** @type {() => Promise<void> | undefined} */
  onResize: debounce(async function () {
    const { width, height } = await window.pre.runGlobalAsync('getScreenSize')
    const isMaximized = window.pre.runSync('isMaximized')
    const w = window.innerWidth
    const isMobile = w <= mobileBreakpoint
    const update = {
      height: window.innerHeight,
      innerWidth: w,
      screenWidth: width,
      screenHeight: height,
      isMaximized,
      isMobile
    }
    window.store.storeAssign(update)
    // Force single-column layout on mobile
    if (isMobile && window.store.layout !== splitMap.c1) {
      window.store.setLayout(splitMap.c1)
    }
    window.pre.runGlobalAsync('setWindowSize', {
      ...update,
      // Restore native dimensions even when the page is zoomed.
      innerWidth: window.outerWidth,
      height: window.outerHeight
    })
  }, 100, {
    leading: true
  }),

  toggleTerminalSearch () {
    if (!window.store.termSearchOpen && refs.get('term-' + window.store.activeTabId)?.isViewPaused()) return
    const now = Date.now()
    if (window.lastToggleTerminalSearch && now - window.lastToggleTerminalSearch < 300) {
      return
    }
    window.lastToggleTerminalSearch = now
    const opening = !window.store.termSearchOpen
    if (!opening) refsStatic.get('term-search')?.clearSearch()
    window.store.termSearchFocusPending = opening
    window.store.termSearchOpen = opening
  },

  setState (name, value) {
    window.store['_' + name] = JSON.stringify(value)
  },

  setSettingItem (v) {
    if (v && v.id === settingSyncId) {
      return requireTermOfUse('sync', () => {
        window.store.settingItem = v
      })
    }
    window.store.settingItem = v
  },

  setTermSearchOption (update) {
    Object.assign(window.store._termSearchOptions, update)
  },

  beforeExit (evt) {
    const { confirmBeforeExit } = window.store.config
    if (
      (confirmBeforeExit &&
      !window.confirmExit) ||
      window.store.isTransporting
    ) {
      evt.returnValue = false
      let mod = null
      mod = Modal.confirm({
        onCancel: () => {
          window.confirmExit = false
          mod.destroy()
        },
        onOk: () => {
          window.confirmExit = true
          window.store[window.exitFunction]()
        },
        title: e('quit'),
        okText: e('ok'),
        cancelText: e('cancel'),
        content: ''
      })
    }
  },

  beforeExitApp (evt, name) {
    let mod = null
    mod = Modal.confirm({
      onCancel: () => {
        window.pre.runGlobalAsync('setCloseAction', 'closeApp')
        mod.destroy()
      },
      onOk: () => {
        window.pre.runGlobalAsync(name)
      },
      title: e('quit'),
      okText: e('ok'),
      cancelText: e('cancel'),
      content: ''
    })
  },

  toggleResolutionEdit () {
    window.store.openResolutionEdit = !window.store.openResolutionEdit
  },

  setTerminalInfos (arr) {
    window.store.setConfig({
      terminalInfos: arr
    })
  },

  getLangName (
    lang = window.store?.config.language || window.initLanguage || 'en_us'
  ) {
    return window.et.langs?.find(item => item.id === lang)?.name
  },

  getLangNames () {
    return window.et.langs.map(d => d.name)
  },

  clearHistory () {
    window.store.history = []
  }
}
