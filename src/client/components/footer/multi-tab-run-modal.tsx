/**
 * Run one command (usually picked from the command history) in several
 * terminals at once.
 *
 * Reuses the footer batch input tab panel (`TabSelectList`) for picking the
 * target terminals, and the same selection state + `batchInput` terminal API
 * the footer batch input uses, so both entry points stay consistent.
 *
 * Pass `onRun(tabIds)`, `preview` and `title` to run something other than a single
 * command line, such as a quick command.
 */

import { auto } from '@electerm/manate/react'
import type { ReactNode } from 'react'
import type { ClientStore } from '../../types/platform'
import {
  Button,
  Modal
} from 'antd'
import { TabSelectList } from './tab-select'
import {
  terminalWebType,
  remoteDesktopTypes
} from '../../common/constants'

const e = window.translate

type Props = {
  store: ClientStore
  onClose: () => void
  title?: ReactNode
  preview?: ReactNode
} & (
  | { cmd: string, onRun?: never }
  | { cmd?: never, onRun: (tabIds: string[]) => ReturnType<ClientStore['runQuickCommandItem']> }
)

export default auto(function MultiTabRunModal (props: Props) {
  const { store, cmd, onClose, onRun, preview, title } = props
  const selectedTabIds = store.batchInputSelectedTabIds
  const tabs = store.tabs.filter(tab => {
    return tab.type !== terminalWebType &&
      !remoteDesktopTypes.has(tab.type ?? '')
  }).sort((a, b) => {
    // current tab goes first
    if (a.id === store.activeTabId) return -1
    if (b.id === store.activeTabId) return 1
    return 0
  })
  const listProps = {
    tabs,
    activeTabId: store.activeTabId,
    selectedTabIds,
    onSelect: store.onSelectBatchInputSelectedTabId,
    onSelectAll: store.selectAllBatchInputTabs,
    onSelectNone: store.selectNoneBatchInputTabs
  }
  function handleRun () {
    // Only the terminals listed here, never a web or remote desktop tab.
    const ids = selectedTabIds.filter(id => tabs.some(t => t.id === id))
    if (onRun) {
      // Quick commands return a promise only when the run has started.
      if (!onRun(ids)) return
    } else {
      if (!store.runBatchInput(cmd, ids)) return
      store.addCmdHistory(cmd)
    }
    onClose()
  }
  return (
    <Modal
      open
      title={title || e('runInAllTerminals')}
      onCancel={onClose}
      destroyOnHidden
      width={520}
      footer={[
        <Button
          key='cancel'
          onClick={onClose}
        >
          {e('cancel')}
        </Button>,
        <Button
          key='run'
          type='primary'
          disabled={!selectedTabIds.length}
          onClick={handleRun}
        >
          {e('ok')}
        </Button>
      ]}
    >
      <div className='multi-tab-run-cmd'>{preview || cmd}</div>
      <TabSelectList {...listProps} />
    </Modal>
  )
})
