import deepCopy from 'json-deep-copy'
import { splitConfig, paneMap } from '../common/constants/layout.js'
import { layoutLsKey } from '../common/constants/storage.js'
import { statusMap } from '../common/constants/connection.js'
import * as ls from '../common/safe-local-storage'
import { distributeTabsEvenly } from '../common/distribute-tabs'
import generate from '../common/id-with-stamp'
import { captureSshSessionState } from './tab.js'

export default {
  cloneToNextLayout (tab = window.store.currentTab) {
    if (!tab) {
      return
    }
    const { store } = window
    const defaultStatus = statusMap.processing
    const { layout, currentLayoutBatch } = store
    const ntb = deepCopy(tab)
    const sessionState = captureSshSessionState(tab, store.config)
    Object.assign(ntb, {
      id: generate(),
      status: defaultStatus,
      isTransporting: undefined,
      pane: paneMap.terminal
    })
    delete ntb._reloadState
    if (sessionState) {
      ntb._reloadState = sessionState
    }
    let maxBatch = splitConfig[layout].children
    if (maxBatch < 2) {
      maxBatch = 2
    }
    ntb.batch = (currentLayoutBatch + 1) % maxBatch
    if (layout === 'c1') {
      store.setLayout('c2', false)
    }
    const newId = store.addTab(ntb)
    // a clone is an internal copy: restore the auto-placeholder flag addTab stripped
    if (tab.autoTitle) {
      store.updateTab(newId, { autoTitle: true })
    }
  },

  // Spread tabs over the panes of a layout with more panes.
  // Only used when leaving the single layout: once more than one pane is on
  // screen the arrangement is the user's, and is left alone.
  distributeTabs (newCount) {
    const { store } = window
    const { tabs } = store
    if (tabs.length < 2) {
      return
    }
    // contiguous chunks keep the tab order: [A B C D E] -> [A B] [C D] [E]
    const batches = distributeTabsEvenly(tabs.length, newCount)
    tabs.forEach((t, i) => {
      t.batch = batches[i]
    })
  },

  // make sure every pane has a valid active tab
  fixActiveTabIds (count) {
    const { store } = window
    for (let b = 0; b < count; b++) {
      const inBatch = store.tabs.filter(t => t.batch === b)
      const key = `activeTabId${b}`
      if (!inBatch.some(t => t.id === store[key])) {
        store[key] = inBatch.length ? inBatch[0].id : ''
      }
    }
    const active = store.tabs.find(t => t.id === store.activeTabId)
    if (active) {
      store[`activeTabId${active.batch}`] = active.id
      store.currentLayoutBatch = active.batch
    }
  },

  setLayout (layout, redistribute = true) {
    const { store } = window
    const prevLayout = store.layout
    const { activeTabId } = store

    // If layout hasn't changed, do nothing
    if (prevLayout === layout) {
      return store.focus()
    }

    // Update layout related properties
    store.prevLayout = prevLayout
    ls.setItem(layoutLsKey, layout)
    store.layout = layout

    // Get the number of batches in new and previous layouts
    const newBatchCount = splitConfig[layout].children
    const prevBatchCount = prevLayout ? splitConfig[prevLayout].children : 0

    // If new layout has fewer batches, we need to adjust tabs
    if (newBatchCount < prevBatchCount) {
      const nb = newBatchCount - 1
      // Directly modify tabs that exceed the new batch count
      for (let i = 0; i < store.tabs.length; i++) {
        const tab = store.tabs[i]
        if (tab.batch >= newBatchCount) {
          store.tabs[i].batch = nb
          if (tab.id === activeTabId) {
            store[`activeTabId${nb}`] = activeTabId
          }
        }
      }

      // Adjust currentLayoutBatch if needed
      if (store.currentLayoutBatch >= newBatchCount) {
        store.currentLayoutBatch = newBatchCount - 1
      }
    } else if (
      redistribute &&
      store.config.autoDistributeTabsWhenLayoutChange &&
      prevBatchCount === 1 &&
      newBatchCount > 1
    ) {
      // leaving the single layout: hand the tabs out evenly
      store.distributeTabs(newBatchCount)
      store.fixActiveTabIds(newBatchCount)
    }
    store.focus()
  }
}
