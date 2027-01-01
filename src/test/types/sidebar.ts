import { createElement, type ComponentProps, type ContextType } from 'react'
import type Sidebar from '../../client/components/sidebar'
import HistoryPanel from '../../client/components/sidebar/history'
import HistoryItem from '../../client/components/sidebar/history-item'
import InfoModal from '../../client/components/sidebar/info-modal'
import TransferModal, { TransferContext } from '../../client/components/sidebar/transfer-modal'
import TransferListControl from '../../client/components/sidebar/transfer-list-control'
import Transporter from '../../client/components/sidebar/transport-ui'
import { refsStatic } from '../../client/components/common/ref'

const { store } = window
declare const onClose: () => void
declare const sidebar: ComponentProps<typeof Sidebar>
sidebar.openWidgetsModal()
sidebar.leftSideBarIcons?.map(id => id.trim())
// @ts-expect-error Counts are numeric, including zero when the host is idle.
sidebar.remoteConnectionCount = '0'

createElement(InfoModal, {
  commandLineHelp: store.commandLineHelp,
  infoModalTab: 'cmd',
  installSrc: store.installSrc,
  upgradeInfo: store.upgradeInfo
})
createElement(HistoryPanel, { store })
createElement(HistoryPanel, { sort: true })
createElement(HistoryItem, { item: store.history[0], onClose })
createElement(HistoryItem, { item: { id: 0, tab: { host: 'example.org' } }, openOnDoubleClick: true })
// @ts-expect-error A partial tab is still required to have a string host if set.
createElement(HistoryItem, { item: { id: 'record', tab: { host: false } } })

const snapshot: ContextType<typeof TransferContext> = store.fileTransfers
createElement(TransferListControl, { fileTransfers: snapshot })
createElement(TransferModal, { onClose })
createElement(TransferModal, { onClose, showEmpty: true })
createElement(Transporter, { transfer: { ...snapshot[0], percent: null }, index: 0 })
// @ts-expect-error The shared render snapshot is read-only. Dragging edits the live queue.
snapshot.splice(0, 1)
// @ts-expect-error An unfinished folder transfer has a null percentage, never a formatted string.
createElement(Transporter, { transfer: { ...snapshot[0], percent: '50%' }, index: 0 })
const queue = refsStatic.get('transfer-queue')
queue?.addToQueue('update', snapshot[0].id, { pausing: true })
queue?.addToQueue('moveTop', snapshot[0].id)
// @ts-expect-error Only updates take a patch.
queue?.addToQueue('delete', snapshot[0].id, { pausing: true })
