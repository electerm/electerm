import deepCopy from 'json-deep-copy'
import { paneMap, type SplitLayout } from '../common/constants/layout.ts'
import { layoutLsKey } from '../common/constants/storage.ts'
import { statusMap } from '../common/constants/connection.ts'
import * as ls from '../common/safe-local-storage.ts'
import { distributeTabsEvenly } from '../common/distribute-tabs.ts'
import generate from '../common/id-with-stamp.ts'
import { reopenTab } from '../models/tab.ts'
import { paneCount } from '../models/tab-navigation.ts'
import { captureSshSessionState } from './tab.ts'
import type { StoreTab } from './init-state'

export default {
  cloneToNextLayout (tab?: StoreTab | null) {
    const { store } = window
    if (tab === undefined) tab = store.currentTab
    if (!tab) {
      return
    }
    const defaultStatus = statusMap.processing
    const { layout, currentLayoutBatch } = store
    const sessionState = captureSshSessionState(tab, store.config)
    const copy: StoreTab = deepCopy(tab)
    const ntb = reopenTab(copy, {
      id: generate(),
      status: defaultStatus,
      isTransporting: undefined,
      pane: paneMap.terminal
    }, sessionState)
    const count = paneCount(layout)
    const maxBatch = Math.max(2, count)
    ntb.batch = (currentLayoutBatch + 1) % maxBatch
    if (count === 1) {
      store.setLayout('c2', false)
    }
    const newId = store.addTab(ntb)
    // a clone is an internal copy: restore the auto-placeholder flag addTab stripped
    if (newId && tab.autoTitle) {
      store.updateTab(newId, { autoTitle: true })
    }
  },

  // Spread tabs over the panes of a layout with more panes.
  // Only used when leaving the single layout: once more than one pane is on
  // screen the arrangement is the user's, and is left alone.
  distributeTabs (newCount: number) {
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
  fixActiveTabIds (count: number) {
    const { store } = window
    for (let b = 0; b < count; b++) {
      const inBatch = store.tabs.filter(t => t.batch === b)
      const key = `activeTabId${b}` as const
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

  setLayout (layout: SplitLayout, redistribute = true) {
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
    const newBatchCount = paneCount(layout)
    const prevBatchCount = prevLayout ? paneCount(prevLayout) : 0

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
