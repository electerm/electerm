import { action } from 'manate'
import { isDropAfterHalf } from '../../common/drop-position.js'
import { isTouchDrag } from '../../common/touch-drag.js'
import isDragOutsideWindow from './detach-tab.js'

let drag
const received = new WeakSet()

export function isTabDrag (data) {
  return data?.types.includes('fromtab') || data?.types.includes('frompinnedtab')
}

export function startTabDrag (e, { id, batch, isPinned }) {
  const source = { id, batch }
  // Route across windows with an opaque, single-use drag id.
  // Never include a tab's settings, screen, or session capability.
  if (!window.et?.isWebApp && Number.isInteger(window.pre?.windowSlot)) {
    source.slot = window.pre.windowSlot
    source.dragId = window.crypto.randomUUID()
    drag = source
    e.dataTransfer.effectAllowed = 'move'
  }
  // Only the format is readable during dragover. It identifies which
  // part of the destination strip can accept this tab.
  e.dataTransfer.setData(isPinned ? 'fromPinnedTab' : 'fromTab', JSON.stringify(source))
}

export function endTabDrag (e, tab) {
  // The other renderer's drop IPC can arrive just after dragend.
  const ended = drag
  if (ended) setTimeout(() => { if (drag === ended) drag = null }, 1000)

  const shouldDetach = e && !window.et?.isWebApp && !isTouchDrag(e.dataTransfer) && isDragOutsideWindow(e, {
    x: window.screenX,
    y: window.screenY,
    width: window.outerWidth,
    height: window.outerHeight
  })
  e?.dataTransfer?.clearData()
  if (shouldDetach) {
    return window.store.moveTabToNewWindow(tab.id, { x: e.screenX, y: e.screenY })
  }
}

export function onTabDropRequest (event, { dragId, ticket }) {
  const { store } = window
  if (!drag || drag.dragId !== dragId ||
      !store.tabs.some(t => t.id === drag.id && t.batch === drag.batch)) {
    return window.pre.runGlobalAsync('offerTab', ticket, null)
  }
  const { id } = drag
  drag = null
  return store.moveTabToWindow(id, ticket)
}

// The tab strip is horizontal. On a phone only the active tab is visible
// there, so the vertical Sessions list is also a reorder target.
export function dropTab (e, batch, target, horizontal = false, after) {
  e.preventDefault()
  const payload = e.dataTransfer.getData('fromTab') || e.dataTransfer.getData('fromPinnedTab')
  if (!payload) return
  let source
  try {
    source = JSON.parse(payload)
  } catch {
    return
  }

  const { store } = window
  const { tabs } = store
  if (source?.id == null) return
  after ??= !!target && isDropAfterHalf(e, e.currentTarget, horizontal)
  if (Number.isInteger(source.slot) && source.slot !== window.pre?.windowSlot) {
    // The same native drop bubbles through a tab, its pane and the document.
    const event = e.nativeEvent || e
    if (received.has(event) || !source.dragId || window.et?.isWebApp || !window.pre) return
    received.add(event)
    const destination = batch ?? store.currentLayoutBatch
    return window.pre.runGlobalAsync('requestTabDrop', source.slot, source.dragId)
      .then(offer => offer && store.receiveTab(offer, destination, target?.id, after))
      .catch(store.onError)
  }
  if (batch === undefined) return
  const from = tabs.findIndex(t => t.id === source.id)
  if (from < 0 || tabs[from].batch !== source.batch) return
  const moved = tabs[from]
  const otherPane = moved.batch !== batch
  if (!target && !otherPane) return
  const to = target && tabs.findIndex(t => t.id === target.id)
  if (target && (to < 0 || from === to)) return
  action(() => {
    if (otherPane) {
      const active = 'activeTabId' + moved.batch
      if (store[active] === moved.id) {
        store[active] = tabs.find(t => t.id !== moved.id && t.batch === moved.batch)?.id || ''
      }
      moved.batch = batch
      // Never leave keyboard commands routed to a now-hidden tab. An
      // unrelated third pane, however, should keep its current focus.
      const destination = 'activeTabId' + batch
      if (store.activeTabId === moved.id || store.activeTabId === store[destination]) {
        store.clickTab(moved.id, batch)
      } else {
        store[destination] = moved.id
      }
    }
    if (target) {
      tabs.splice(from, 1)
      tabs.splice(to + Number(after) - Number(from < to), 0, moved)
    }
  })()
  if (horizontal) store.focus()
}
