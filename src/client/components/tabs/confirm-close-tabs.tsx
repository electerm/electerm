import Modal from '../common/modal'
import createTitle from '../../common/create-title'
import type { StoreTab } from '../../store/init-state'

const e = window.translate

/** The tabs a confirmation dialog is about to end. */
export function TabsInUse ({ tabs }: { tabs: readonly StoreTab[] }) {
  const { disableTabIndex } = window.store.config
  return (
    <>
      <div>{e('sessions')}</div>
      <ul className='confirm-close-tabs'>
        {tabs.map(tab => (
          <li key={tab.id}>{disableTabIndex ? '' : `${tab.tabCount}. `}{createTitle(tab)}</li>
        ))}
      </ul>
    </>
  )
}

/** List only the tabs that are still in use. */
export default function confirmCloseTabs (tabs: readonly StoreTab[], onOk: () => void) {
  Modal.confirm({
    title: e('close'),
    nativeDialog: true,
    // Keys typed for the terminal must not confirm the dialog.
    focusCancel: true,
    content: <TabsInUse tabs={tabs} />,
    okText: e('close'),
    cancelText: e('cancel'),
    // Wait for the native dialog to close before the next tab takes focus.
    onOk: () => queueMicrotask(onOk)
  })
}
