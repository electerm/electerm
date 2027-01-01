/**
 * extend store
 */

import { getTerminalRef } from '../components/common/ref'
import { recoverVisibleTerminals } from '../components/terminal/terminal-render-recovery.mts'
import type { StoreState } from './init-state'

type PaneKey = Extract<keyof StoreState, `activeTabId${number}`>

export default {
  focus () {
    window.focused = true
    const { store } = window
    // Every pane keeps its own current tab in `activeTabId<batch>`, and the
    // number of batches follows the layout, so they are derived instead of
    // listing a fixed 0..3 (a stale literal silently stops covering panes as
    // soon as the pane count changes).
    const batchTabIds = Object.keys(store)
      .filter((key): key is PaneKey => /^activeTabId\d+$/.test(key))
      .map(key => store[key])
    recoverVisibleTerminals(
      [...batchTabIds, store.activeTabId],
      getTerminalRef,
      store.activeTabId
    )
  },

  blur () {
    window.focused = false
    getTerminalRef(window.store.activeTabId)?.term?.blur()
  },

  onBlur () {
    window.focused = false
  },

  selectall () {
    const active = document.activeElement
    if (active && 'select' in active && typeof active.select === 'function') active.select()
    // The native menu bypasses keydown. Selecting the terminal behind the
    // paste editor would also overwrite the clipboard when copy-on-select is on.
    if (document.querySelector('dialog.custom-modal-wrap[open]')) return
    getTerminalRef(window.store.activeTabId)?.term?.selectAll()
  },

  triggerResize () {
    window.store.resizeTrigger = window.store.resizeTrigger ? 0 : 1
    window.dispatchEvent(new Event('resize'))
  },

  toggleSessFullscreen (fullscreen: boolean) {
    window.store.fullscreen = fullscreen
    setTimeout(window.store.triggerResize, 500)
  }
}
