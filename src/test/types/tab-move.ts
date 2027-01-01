import type { FtpSnapshot, TerminalSnapshot } from '../../client/types/tab-move'

declare const terminal: TerminalSnapshot
declare const ftp: FtpSnapshot
const { store, pre } = window
const tab = store.tabs[0]
const endpoint = { pid: tab.id, attachToken: 'session' }
store.moveTabToNewWindow(tab.id, { x: -30, y: 20 }) satisfies Promise<boolean>
store.moveTabToWindow(tab.id, 'ticket') satisfies Promise<boolean>
// @ts-expect-error A drag position needs both screen coordinates.
store.moveTabToNewWindow(tab.id, { x: 10 })

const ticket = await pre.runGlobalAsync('moveTabToNewWindow')
// @ts-expect-error Opening a destination can fail before a ticket is issued.
pre.runGlobalAsync('offerTab', ticket, null)
if (ticket) {
  pre.runGlobalAsync('offerTab', ticket, null) satisfies Promise<boolean>
  pre.runGlobalAsync('offerTab', ticket, { tab })
  pre.runGlobalAsync('offerTab', ticket, { tab, endpoint, snapshot: terminal })
  pre.runGlobalAsync('offerTab', ticket, { tab, endpoint: { ...endpoint, ftpId: 'ftp' }, snapshot: ftp })
  // @ts-expect-error A live screen requires a transferable endpoint.
  pre.runGlobalAsync('offerTab', ticket, { tab, snapshot: terminal })
  // @ts-expect-error A file listing also requires the existing FTP client ID.
  pre.runGlobalAsync('offerTab', ticket, { tab, endpoint, snapshot: ftp })
  // @ts-expect-error A reopened tab has no session to transfer.
  pre.runGlobalAsync('offerTab', ticket, { tab, endpoint })
}

const offer = await pre.runGlobalAsync('requestTabDrop', 2, 'drag')
if (offer) {
  store.receiveTab(offer, 1, tab.id, true) satisfies Promise<boolean>
  // @ts-expect-error Only the claim can return a session endpoint.
  offer.endpoint.attachToken.trim()
  const { snapshot } = offer
  if (snapshot && 'screen' in snapshot) {
    snapshot.screen.trim()
    snapshot.backgroundTasks[0].command.trim()
    // @ts-expect-error A terminal snapshot lacks the FTP directory listing.
    snapshot.remoteFiles.slice()
  }
  const claimed = await pre.runGlobalAsync('claimTab', offer.ticket, true)
  if (claimed && claimed !== true) claimed.attachToken.trim()
}

if (terminal.triggers) {
  const { rules, deferred } = terminal.triggers
  rules.push([3, rules[0][1]])
  deferred.push([3, 'prompt'])
  // @ts-expect-error A stored trigger key may be numeric.
  rules[0][0].trim()
}
