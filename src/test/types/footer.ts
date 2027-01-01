import { createElement, type ComponentProps } from 'react'
import { getTerminalRef } from '../../client/components/common/ref'
import FooterEntry from '../../client/components/footer/footer-entry'
import BatchInput from '../../client/components/footer/batch-input'
import { TabSelectList } from '../../client/components/footer/tab-select'
import CmdHistory from '../../client/components/footer/cmd-history'
import MultiTabRunModal from '../../client/components/footer/multi-tab-run-modal'
import TerminalViewButton from '../../client/components/footer/terminal-view-button'
import { idleActivity, observeOutputActivity, recordOutput } from '../../client/components/footer/terminal-view-activity.mts'

const { store } = window
const { tabs, activeTabId, isMobile, batchInputSelectedTabIds } = store
createElement(FooterEntry, { store })
createElement(CmdHistory, { store, inline: true })
const batch = { tabs, activeTabId, isMobile, batchInputSelectedTabIds, input: store.runBatchInput }
createElement(BatchInput, batch)
// @ts-expect-error A refused run must leave the unsent command in the input.
createElement(BatchInput, { ...batch, input: () => {} })
const list: ComponentProps<typeof TabSelectList> = {
  tabs,
  activeTabId,
  selectedTabIds: batchInputSelectedTabIds,
  onSelect: store.onSelectBatchInputSelectedTabId,
  onSelectAll: store.selectAllBatchInputTabs,
  onSelectNone: store.selectNoneBatchInputTabs
}
list.onSelect(activeTabId)
// @ts-expect-error The selector passes a tab ID, not a tab.
list.onSelect(tabs[0])

const modal = { store, onClose: () => {} }
createElement(MultiTabRunModal, { ...modal, cmd: store.terminalCommandHistory[0].cmd })
createElement(MultiTabRunModal, {
  ...modal,
  preview: createElement('b', null, 'Quick command'),
  onRun: ids => store.runQuickCommandItem(store.qmRunInTabsId, ids)
})
// @ts-expect-error The modal needs a command line or a custom run callback.
createElement(MultiTabRunModal, modal)
// @ts-expect-error The quick command runner returns a promise or undefined.
createElement(MultiTabRunModal, { ...modal, onRun: () => true })

const pane = getTerminalRef(activeTabId)
createElement(TerminalViewButton, { pane })
if (pane) {
  pane.switchEncoding('utf-8')
  const stop = observeOutputActivity(pane, busy => busy satisfies boolean)
  pane.onOutputActivity?.(1000, 0, 128)
  stop()
  // @ts-expect-error Pausing a view requires a boolean.
  pane.setViewPaused('yes')
}
const activity = recordOutput(idleActivity, 1000, 0, 128)
recordOutput(activity, 1800, 0, 256).busy satisfies boolean
// @ts-expect-error The output observer receives a byte count.
recordOutput(activity, 1800, 0, 'output')
