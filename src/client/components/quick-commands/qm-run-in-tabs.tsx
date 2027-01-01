/**
 * pick the terminals to run a quick command in, with the same picker the
 * command history uses
 */
import type { ClientStore } from '../../types/platform'
import { auto } from '@electerm/manate/react'
import MultiTabRunModal from '../footer/multi-tab-run-modal'

const e = window.translate

export default auto(function QmRunInTabs ({ store }: { store: ClientStore }) {
  const id = store.qmRunInTabsId
  const qm = id && store.currentQuickCommands.find(q => q.id === id)
  if (!qm) {
    return null
  }
  const count = (qm.commands || []).length || 1
  const preview = (
    <>
      <b>{qm.name}</b>
      <span className='mg1l'>({count} {e('steps').toLowerCase()})</span>
    </>
  )
  function handleClose () {
    window.store.qmRunInTabsId = ''
  }
  return (
    <MultiTabRunModal
      store={store}
      title={e('runInTerminals')}
      preview={preview}
      onRun={tabIds => window.store.runQuickCommandItem(qm.id, tabIds)}
      onClose={handleClose}
    />
  )
})
