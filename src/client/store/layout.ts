/**
 * split layout divider positions
 */
import {
  layoutSplitsLsKey,
  splitMap
} from '../common/constants.ts'
import * as ls from '../common/safe-local-storage.ts'
import {
  type LayoutTable,
  normalizeSplits,
  getDefaultSplits,
  moveSplit
} from '../components/layout/layout-splits.ts'

function isRecord (value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function loadLayoutSplits () {
  const value = ls.getItemJSON(layoutSplitsLsKey, {})
  const saved = isRecord(value) ? value : {}
  const splits: Partial<Record<string, number[]>> = {}
  for (const layout of Object.keys(splitMap)) {
    splits[layout] = normalizeSplits(layout, saved[layout])
  }
  // Every built-in layout was populated. Unknown saved names may be absent.
  return splits as LayoutTable<number[]>
}

export default {
  // Fractions of the layout area, one entry per layout, so switching layouts
  // and restarting the app both keep the proportions the user dragged.
  setLayoutSplit (index: number, fraction: number, total: number) {
    const { store } = window
    const { layout } = store
    const next = moveSplit(layout, store.layoutSplits[layout], index, fraction, total)
    store.layoutSplits = {
      ...store.layoutSplits,
      [layout]: next
    }
  },

  resetLayoutSplit (index: number, total: number) {
    const { store } = window
    const fraction = getDefaultSplits(store.layout)[index]
    store.setLayoutSplit(index, fraction, total)
  },

  // Called once when a drag/keyboard adjustment settles: writing on every
  // pointer move would hammer localStorage for the whole gesture.
  saveLayoutSplits () {
    ls.setItemJSON(layoutSplitsLsKey, window.store.layoutSplits)
    window.store.triggerResize()
  }
}
