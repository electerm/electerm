import uid from './id-with-stamp.ts'
import { tabFromConnection } from '../models/tab.ts'

const e = window.translate
window.et.tabCount = 0

export function updateCount () {
  window.et.tabCount++
  return window.et.tabCount
}

export default function newTerm (removeTitle?: boolean) {
  const tab = tabFromConnection<{ title?: string, autoTitle?: boolean }, string>({}, uid())
  if (!removeTitle) {
    tab.title = e('newTerminal')
    tab.autoTitle = true
  }
  return tab
}
