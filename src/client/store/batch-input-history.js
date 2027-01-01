/**
 * batch input functions
 */

import copy from 'json-deep-copy'
import { maxBatchInput, batchInputLsKey } from '../common/constants'
import { uniq } from 'lodash-es'
import * as ls from '../common/safe-local-storage'
import { action } from 'manate'
import { getBatchTerminals } from './quick-command'

export default {
  addBatchInput (str) {
    let batchInputs = copy(window.store.batchInputs)
    batchInputs.push(str)
    batchInputs = uniq(batchInputs)
    const len = batchInputs.length
    if (len > maxBatchInput) {
      batchInputs = batchInputs.slice(len - maxBatchInput)
    }
    ls.setItemJSON(batchInputLsKey, batchInputs)
    window.store.batchInputs = batchInputs
  },

  clearBatchInput () {
    window.store.batchInputs = []
    ls.setItemJSON(batchInputLsKey, [])
  },

  runBatchInput (cmd, ids) {
    const targets = getBatchTerminals(ids)
    if (!targets) return false
    targets.forEach(term => term.batchInput(cmd))
    return true
  },

  runCommandInTerminal (cmd) {
    getBatchTerminals(window.store.batchInputSelectedTabIds)?.forEach(term => term.runQuickCommand(cmd))
  },

  updateBatchInputSelectedTabIds () {
    const { store } = window
    if (!store._batchInputSelectedTabIds.has(store.activeTabId)) {
      store._batchInputSelectedTabIds = new Set([store.activeTabId])
    }
  },

  /** @type {(id: string) => void} */
  onSelectBatchInputSelectedTabId: action(function (id) {
    const { store } = window
    const { _batchInputSelectedTabIds } = store
    if (_batchInputSelectedTabIds.has(id)) {
      _batchInputSelectedTabIds.delete(id)
    } else {
      _batchInputSelectedTabIds.add(id)
    }
    if (_batchInputSelectedTabIds.size === 0) {
      _batchInputSelectedTabIds.add(store.activeTabId)
    }
  }),

  /** @type {() => void} */
  filterBatchInputSelectedTabIds: action(function () {
    const { store } = window
    const { _batchInputSelectedTabIds, tabs } = store
    const validTabIds = new Set(tabs.map(tab => tab.id))

    // Filter out invalid tab IDs
    for (const id of _batchInputSelectedTabIds) {
      if (!validTabIds.has(id)) {
        _batchInputSelectedTabIds.delete(id)
      }
    }

    // If no valid tabs are selected, add the active tab
    if (_batchInputSelectedTabIds.size === 0) {
      _batchInputSelectedTabIds.add(store.activeTabId)
    }
  }),

  selectAllBatchInputTabs () {
    const { store } = window
    const { tabs } = store
    store._batchInputSelectedTabIds = new Set(tabs.map(tab => tab.id))
  },

  /** @type {() => void} */
  selectNoneBatchInputTabs: action(function () {
    const { store } = window
    store._batchInputSelectedTabIds.clear()
    // Ensure at least the active tab is selected
    store._batchInputSelectedTabIds.add(store.activeTabId)
  })
}
