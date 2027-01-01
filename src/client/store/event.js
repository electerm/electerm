/**
 * extend store
 */

import { refs } from '../components/common/ref'
import { recoverVisibleTerminals } from '../components/terminal/terminal-render-recovery.mjs'

export default {
  focus () {
    window.focused = true
    const { store } = window
    // Every pane keeps its own current tab in `activeTabId<batch>`, and the
    // number of batches follows the layout, so they are derived instead of
    // listing a fixed 0..3 (a stale literal silently stops covering panes as
    // soon as the pane count changes).
    const batchTabIds = Object.keys(store)
      .filter(key => /^activeTabId\d+$/.test(key))
      .map(key => store[key])
    recoverVisibleTerminals(
      [...batchTabIds, store.activeTabId],
      id => refs.get('term-' + id),
      store.activeTabId
    )
  },

  blur () {
    window.focused = false
    refs.get('term-' + window.store.activeTabId)?.term?.blur()
  },

  onBlur () {
    window.focused = false
  },

  selectall () {
    document.activeElement?.select?.()
    // The native menu bypasses keydown. Selecting the terminal behind the
    // paste editor would also overwrite the clipboard when copy-on-select is on.
    if (document.querySelector('dialog.custom-modal-wrap[open]')) return
    refs.get('term-' + window.store.activeTabId)?.term?.selectAll()
  },

  triggerResize () {
    window.store.resizeTrigger = window.store.resizeTrigger ? 0 : 1
    window.dispatchEvent(new Event('resize'))
  },

  toggleSessFullscreen (fullscreen) {
    window.store.fullscreen = fullscreen
    setTimeout(window.store.triggerResize, 500)
  }
}
