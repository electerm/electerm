import Modal from '../common/modal'
import createTitle from '../../common/create-title'
import type { StoreTab } from '../../store/init-state'

const e = window.translate

/** List only the tabs that are still in use. */
export default function confirmCloseTabs (tabs: readonly StoreTab[], onOk: () => void) {
  const { disableTabIndex } = window.store.config
  Modal.confirm({
    title: e('close'),
    nativeDialog: true,
    // Keys typed for the terminal must not confirm the dialog.
    focusCancel: true,
    content: (
      <>
        <div>{e('sessions')}</div>
        <ul className='confirm-close-tabs'>
          {tabs.map(tab => (
            <li key={tab.id}>{disableTabIndex ? '' : `${tab.tabCount}. `}{createTitle(tab)}</li>
          ))}
        </ul>
      </>
    ),
    okText: e('close'),
    cancelText: e('cancel'),
    // Wait for the native dialog to close before the next tab takes focus.
    onOk: () => queueMicrotask(onOk)
  })
}
