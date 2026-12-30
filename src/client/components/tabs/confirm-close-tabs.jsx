import Modal from '../common/modal'
import createTitle from '../../common/create-title'

const e = window.translate

/**
 * Ask before closing tabs that are still in use.
 * @param {object[]} tabs only the tabs in use, listed in the dialog
 * @param {function} onOk
 */
export default function confirmCloseTabs (tabs, onOk) {
  const { disableTabIndex } = window.store.config
  Modal.confirm({
    title: e('close'),
    nativeDialog: true,
    // Keys typed for the terminal must not confirm the dialog.
    focusCancel: true,
    content: (
      <>
        <div>Still connected:</div>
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
