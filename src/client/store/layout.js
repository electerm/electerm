/**
 * split layout divider positions
 */
import {
  layoutSplitsLsKey,
  splitMap
} from '../common/constants'
import * as ls from '../common/safe-local-storage'
import {
  normalizeSplits,
  getDefaultSplits,
  moveSplit
} from '../components/layout/layout-splits.js'

export function loadLayoutSplits () {
  const saved = ls.getItemJSON(layoutSplitsLsKey, {})
  return Object.keys(splitMap).reduce((prev, layout) => ({
    ...prev,
    [layout]: normalizeSplits(layout, saved[layout])
  }), {})
}

export default {
  // Fractions of the layout area, one entry per layout, so switching layouts
  // and restarting the app both keep the proportions the user dragged.
  setLayoutSplit (index, fraction, total) {
    const { store } = window
    const { layout } = store
    const next = moveSplit(layout, store.layoutSplits[layout], index, fraction, total)
    store.layoutSplits = {
      ...store.layoutSplits,
      [layout]: next
    }
  },

  resetLayoutSplit (index, total) {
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
