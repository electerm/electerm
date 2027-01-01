import {
  getTerminalRef, getSftpRef, getTabRef, getTransferRef, getFileRef, getTabBarRef,
  refs, refsStatic, pendingTabMoves, sharedSshRequests
} from '../../client/components/common/ref'
import { eventToRemotePos } from '../../client/components/common/remote-pointer'
import type { ComponentProps } from 'react'
import type RemoteSessionShell from '../../client/components/common/remote-session-shell'

const tab = window.store.tabs[0]
const localInfo = { id: tab.id, pid: tab.id, logName: 'session', isActive: true }
window.store.terminalInfoProps = localInfo
window.store.terminalInfoProps = { ...localInfo, isRemote: tab.host }
// @ts-expect-error Terminal.isRemote() supplies the hostname.
window.store.terminalInfoProps = { ...localInfo, isRemote: true }
getTerminalRef(tab.id)?.zoom(-1)
getSftpRef(tab.id)?.localListDebounce()
getTabRef(tab.id)?.props.tab.id.trim()
const row = getTransferRef({ id: 1, transferBatch: 'batch' })
row?.onDecision('skip')
row?.onDecision('renameAll')
row?.onDecision('mergeOrOverwriteAll')
// @ts-expect-error The conflict dialog maps skipAll to skip for each row.
row?.onDecision('skipAll')
// @ts-expect-error Pending row policies use the same individual decision.
if (row) row.resolvePolicy = 'skipAll'
getFileRef(2)?.cancelClickRename()
getTabBarRef(tab.batch)?.getSortedTabs()
const chat = refsStatic.get('AIChat')
chat?.submitExplanation('Explain')
refsStatic.get('oldState-bookmarks')?.map(row => row.id)
pendingTabMoves.get(tab)?.ticket.trim()
sharedSshRequests.set(tab, { pid: 'source', token: 'token' })
const { x, y } = eventToRemotePos({ clientX: 0, clientY: 10 }, null, 800, 600)
const shell: ComponentProps<typeof RemoteSessionShell> = { fit: true }
shell.onViewportResize?.(x, y)

// @ts-expect-error A terminal cannot stand in for the file manager.
getTerminalRef(tab.id)?.remoteListDebounce()
// @ts-expect-error A component may be unmounted.
getTabRef(tab.id).props.tab.id.trim()
// @ts-expect-error References to dialogs and panels cannot be exchanged.
if (chat) refsStatic.add('import-progress', chat)
// @ts-expect-error Tab handoff requires the live tab object.
pendingTabMoves.get(tab.id)
// @ts-expect-error Shared SSH requests must include a token.
sharedSshRequests.set(tab, { pid: 'source' })

// Terminal instances register before lazy xterm imports resolve.
refs.add('term-info-example', { setState () {} })
refs.get('term-info-example')?.setState({ saveTerminalLogToFile: true })
// @ts-expect-error Recording state lives on the terminal, not the info panel.
refs.get('term-info-example')?.setState({ recording: true })
getTerminalRef(tab.id)?.setState({ recording: true })
refs.get('term-example')?.zoom(1)
getTerminalRef(tab.id)?.term?.selectAll()
// @ts-expect-error An info panel cannot register as a terminal.
refs.add('term-example', { setState () {} })
// @ts-expect-error xterm may still be loading.
getTerminalRef(tab.id)?.term.selectAll()
// @ts-expect-error The serializer is initialized with xterm.
getTerminalRef(tab.id)?.serializeAddon.serialize()
// @ts-expect-error The tracker may still be loading.
getTerminalRef(tab.id)?.cmdAddon.cwd.trim()
refsStatic.add('bookmarks-scroll-position', 30)
refsStatic.get('bookmarks-scroll-position')?.toFixed()
refsStatic.forEach(value => {
  // @ts-expect-error This map also contains primitives and JavaScript-only refs.
  if ('clearSearch' in value) value.clearSearch()
})

// @ts-expect-error Only desktop session ports can suspend a live terminal.
getTerminalRef(tab.id)?.socket?.suspendForMove()
const files = getSftpRef(tab.id)
// @ts-expect-error Closing a remote session clears the client to null.
if (files?.sftp !== undefined) files.sftp.list('/')
// @ts-expect-error The pane can remain mounted after editors are closed.
if (files?.remoteEditors !== undefined) files.remoteEditors.hasEdits()
