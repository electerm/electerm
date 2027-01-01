/**
 * sessions not proper closed related functions
 */

import { debounce } from 'lodash-es'
import { getTerminalRef } from '../components/common/ref'

// Manate wraps store methods, so only the call signature survives.
const zoomTerminal: (delta: number) => void = debounce(function (delta: number) {
  const term = getTerminalRef(window.store.activeTabId)
  if (!term) {
    return
  }
  term.zoom(delta > 0 ? 1 : -1)
}, 500)

export default {
  zoomTerminal
}
