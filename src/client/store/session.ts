/**
 * sessions not proper closed related functions
 */

import { debounce } from 'lodash-es'
import { getTerminalRef } from '../components/common/ref'

export default {
  zoomTerminal: debounce(function (delta: number) {
    const term = getTerminalRef(window.store.activeTabId)
    if (!term) {
      return
    }
    term.zoom(delta > 0 ? 1 : -1)
  }, 500)
}
