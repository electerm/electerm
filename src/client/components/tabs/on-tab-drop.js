import { action } from 'manate'
import { isDropAfterHalf } from '../../common/drop-position.js'

export function startTabDrag (e, { id, batch }) {
  e.dataTransfer.setData('fromTab', JSON.stringify({ id, batch }))
}

// The tab strip is horizontal. On a phone only the active tab is visible
// there, so the vertical Sessions list is also a reorder target.
export function dropTab (e, batch, target, horizontal = false) {
  e.preventDefault()
  const payload = e.dataTransfer.getData('fromTab')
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
  const from = tabs.findIndex(t => t.id === source.id)
  if (from < 0 || tabs[from].batch !== source.batch) return
  const moved = tabs[from]
  const otherPane = moved.batch !== batch
  if (!target && !otherPane) return
  const to = target && tabs.findIndex(t => t.id === target.id)
  if (target && (to < 0 || from === to)) return
  const after = target && isDropAfterHalf(e, e.currentTarget, horizontal)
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
