import handleError from '../common/error-handler'
import Modal from '../components/common/modal'
import { debounce } from 'lodash-es'
import { mobileBreakpoint, splitMap } from '../common/constants/layout.ts'
import { settingSyncId } from '../common/constants/settings.ts'
import { refsStatic, getTerminalRef } from '../components/common/ref'
import { requireTermOfUse } from '../common/term-of-use'
import * as appWindow from '../services/window.ts'
import type { StoreState } from './init-state'
import type { StoreConfig } from '../types/platform'
import type { ExitAction } from '../types/ipc'

type StoreUpdate = Partial<StoreState> & { screenWidth?: number, screenHeight?: number }

const e = window.translate
const { assign } = Object

function getLangName (lang: string = window.store?.config.language || window.initLanguage || 'en_us') {
  return window.et.langs?.find(item => item.id === lang)?.name
}

// Manate wraps store methods, so only the call signature survives.
const onResize: () => Promise<void> | undefined = debounce(async function (): Promise<void> {
  const { width, height } = await appWindow.getScreenSize()
  const isMaximized = appWindow.isMaximized()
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
  appWindow.setWindowSize({
    ...update,
    // Restore native dimensions even when the page is zoomed.
    innerWidth: window.outerWidth,
    height: window.outerHeight
  })
}, 100, {
  leading: true
})

export default {
  storeAssign (updates: StoreUpdate) {
    assign(window.store, updates)
  },

  onError (e: unknown) {
    handleError(e)
  },

  updateConfig (ext: Partial<StoreConfig>) {
    window.store.setConfig(ext)
  },

  onResize,

  toggleTerminalSearch () {
    if (!window.store.termSearchOpen && getTerminalRef(window.store.activeTabId)?.isViewPaused()) return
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

  setState (name: string, value: unknown) {
    Reflect.set(window.store, '_' + name, JSON.stringify(value))
  },

  setSettingItem (v: StoreState['settingItem']): void {
    if (v && v.id === settingSyncId) {
      return requireTermOfUse('sync', () => {
        window.store.settingItem = v
      })
    }
    window.store.settingItem = v
  },

  setTermSearchOption (update: Partial<StoreState['_termSearchOptions']>) {
    Object.assign(window.store._termSearchOptions, update)
  },

  beforeExit (evt: Event) {
    const { confirmBeforeExit } = window.store.config
    if (
      (confirmBeforeExit &&
      !window.confirmExit) ||
      window.store.isTransporting
    ) {
      evt.returnValue = false
      const mod = Modal.confirm({
        onCancel: () => {
          window.confirmExit = false
          mod.destroy()
        },
        onOk: () => {
          window.confirmExit = true
          if (window.exitFunction) window.store[window.exitFunction]()
        },
        title: e('quit'),
        okText: e('ok'),
        cancelText: e('cancel'),
        content: ''
      })
    }
  },

  beforeExitApp (evt: unknown, name: ExitAction) {
    const mod = Modal.confirm({
      onCancel: () => {
        appWindow.cancelExit()
        mod.destroy()
      },
      onOk: () => {
        appWindow.confirmExit(name)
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

  setTerminalInfos (arr: string[]) {
    window.store.setConfig({
      terminalInfos: arr
    })
  },

  getLangName,

  getLangNames () {
    return window.et.langs?.map(d => d.name) || []
  },

  clearHistory () {
    window.store.history = []
  }
}
