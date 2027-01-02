import Modal from '../common/modal'
import { isTabInUse } from '../../common/tab-in-use'
import { TabsInUse } from './confirm-close-tabs'

const e = window.translate

interface QuitActions {
  onOk: () => void
  onCancel: () => void
}

/** Ask before quitting, and list the tabs of this window that are still in use. */
export default function confirmQuit ({ onOk, onCancel }: QuitActions) {
  const tabs = window.store.tabs.filter(isTabInUse)
  const inUse = tabs.length > 0
  Modal.confirm({
    title: e('quit'),
    // Keys typed for a live terminal must not confirm the dialog.
    nativeDialog: inUse,
    focusCancel: inUse,
    content: inUse ? <TabsInUse tabs={tabs} /> : '',
    okText: e('ok'),
    cancelText: e('cancel'),
    onOk,
    onCancel
  })
}
