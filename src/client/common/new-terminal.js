import uid from './id-with-stamp.js'
import { tabFromConnection } from '../models/tab.js'

const e = window.translate
window.et.tabCount = 0

export function updateCount () {
  window.et.tabCount++
  return window.et.tabCount
}

export default function newTerm (removeTitle) {
  const tab = tabFromConnection({}, uid())
  if (!removeTitle) {
    tab.title = e('newTerminal')
    tab.autoTitle = true
  }
  return tab
}
