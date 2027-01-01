import { action } from '@electerm/manate'
import type { DragEvent } from 'react'
import { isDropAfterHalf } from '../../common/drop-position.ts'
import { isTouchDrag } from '../../common/touch-drag.ts'
import type { StoreTab } from '../../store/init-state'
import type { IpcListener } from '../../types/ipc'
import isDragOutsideWindow from './detach-tab.ts'

interface WindowDrag extends Pick<StoreTab, 'id' | 'batch'> {
  slot: number
  dragId: string
}

type DropRequest = Parameters<IpcListener<'tab-drop'>>[1]
type DropSource = Pick<StoreTab, 'id'> & Partial<WindowDrag>
let drag: WindowDrag | null = null
const received = new WeakSet<globalThis.DragEvent>()

export function isTabDrag (data: globalThis.DataTransfer | null) {
  return data?.types.includes('fromtab') || data?.types.includes('frompinnedtab')
}

export function startTabDrag (e: DragEvent, { id, batch, isPinned }: Pick<StoreTab, 'id' | 'batch' | 'isPinned'>) {
  const source = { id, batch }
  // Route across windows with an opaque, single-use drag id.
  // Never include a tab's settings, screen, or session capability.
  const slot = window.pre?.windowSlot
  if (!window.et?.isWebApp && slot !== undefined && Number.isInteger(slot)) {
    drag = Object.assign(source, { slot, dragId: window.crypto.randomUUID() })
    e.dataTransfer.effectAllowed = 'move'
  }
  // Only the format is readable during dragover. It identifies which
  // part of the destination strip can accept this tab.
  e.dataTransfer.setData(isPinned ? 'fromPinnedTab' : 'fromTab', JSON.stringify(source))
}

export function endTabDrag (e: Pick<globalThis.DragEvent, 'screenX' | 'screenY' | 'dataTransfer'>, tab: Pick<StoreTab, 'id'>) {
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
  if (!shouldDetach) return
  return window.store.moveTabToNewWindow(tab.id, { x: e.screenX, y: e.screenY })
}

export function onTabDropRequest (event: unknown, { dragId, ticket }: DropRequest) {
  const { store } = window
  const source = drag
  if (!source || source.dragId !== dragId ||
      !store.tabs.some(t => t.id === source.id && t.batch === source.batch)) {
    return window.pre.runGlobalAsync('offerTab', ticket, null)
  }
  drag = null
  return store.moveTabToWindow(source.id, ticket)
}

function readSource (payload: string): DropSource | undefined {
  let source: unknown
  try {
    source = JSON.parse(payload)
  } catch {
    return
  }
  if (!source || typeof source !== 'object' || !('id' in source) || typeof source.id !== 'string') return
  const batch = 'batch' in source ? source.batch : undefined
  const slot = 'slot' in source ? source.slot : undefined
  const dragId = 'dragId' in source ? source.dragId : undefined
  if (batch !== undefined && typeof batch !== 'number') return
  if (slot !== undefined && (typeof slot !== 'number' || !Number.isInteger(slot))) return
  if (dragId !== undefined && typeof dragId !== 'string') return
  return { id: source.id, batch, slot, dragId }
}

// Only the document-wide native listener drops without a destination pane.
// The tab strip is horizontal. On a phone only the active tab is visible
// there, so the vertical Sessions list is also a reorder target.
type DropArgs =
  | [event: globalThis.DragEvent]
  | [event: DragEvent, batch: number, target?: Pick<StoreTab, 'id'>, horizontal?: boolean, after?: boolean]

export function dropTab (...args: DropArgs) {
  const [e, batch, target, horizontal = false, insertAfter] = args
  e.preventDefault()
  const { dataTransfer } = e
  if (!dataTransfer) return
  const payload = dataTransfer.getData('fromTab') || dataTransfer.getData('fromPinnedTab')
  if (!payload) return
  const source = readSource(payload)
  if (!source) return
  const { store } = window
  const { tabs } = store
  const element = args.length === 1 ? null : args[0].currentTarget
  const after = insertAfter ?? (!!target && isDropAfterHalf(e, element, horizontal))
  if (source.slot !== undefined && source.slot !== window.pre?.windowSlot) {
    // The same native drop bubbles through a tab, its pane and the document.
    const event = 'nativeEvent' in e ? e.nativeEvent : e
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
  const to = target ? tabs.findIndex(t => t.id === target.id) : -1
  if (target && (to < 0 || from === to)) return
  action(() => {
    if (otherPane) {
      const active = `activeTabId${moved.batch}` as const
      if (store[active] === moved.id) {
        store[active] = tabs.find(t => t.id !== moved.id && t.batch === moved.batch)?.id || ''
      }
      moved.batch = batch
      // Never leave keyboard commands routed to a now-hidden tab. An
      // unrelated third pane, however, should keep its current focus.
      const destination = `activeTabId${batch}` as const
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
  return undefined
}
