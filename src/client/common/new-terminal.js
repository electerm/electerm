/**
 * output default new terminal data obj
 */

import uid from './id-with-stamp'
import {
  paneMap
} from './constants'

const e = window.translate
window.et.tabCount = 0

export function updateCount (tab) {
  window.et.tabCount++
  return window.et.tabCount
}

export default (removeTitle) => {
  const res = {
    id: uid(),
    status: 'processing',
    pane: paneMap.terminal,
    title: e('newTerminal'),
    // auto-generated placeholder, not a user-set title
    autoTitle: true
  }
  if (removeTitle) {
    delete res.title
    delete res.autoTitle
  }
  return res
}
