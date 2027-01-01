import type Term from '../../client/components/terminal/terminal'
import type { TerminalProps } from '../../client/components/terminal/mixins'
import type { SendResult } from '../../client/types/socket'
import { refs } from '../../client/components/common/ref'

declare const pane: Term
declare const props: TerminalProps
refs.add(pane.id, pane)
pane.checkConfigChange(props, pane.props)
pane.setViewPaused(true)
pane.runQuickCommand('pwd', true)
pane.setState({ matchIndex: -1, searchResults: [] })
pane.socket?.send('pwd') satisfies SendResult
pane.term?.focus()
pane.attachAddon?.dispose()
// @ts-expect-error The pane is registered before the lazy terminal is ready.
pane.term.focus()
// @ts-expect-error The socket can already be gone during teardown.
pane.socket.close()
// @ts-expect-error The data callback receives text from xterm.
pane.onData(new Uint8Array(1))
// @ts-expect-error A pane does not broadcast a string as a list of targets.
pane.broadcastSocketData('pwd', 'all')
// @ts-expect-error A reload works on the tab, not the session ID.
pane.props.reloadTab(pane.pid)
// @ts-expect-error The pane is visible to refs before the session is created.
pane.pid.toUpperCase()
// @ts-expect-error No exit time is known until a shell attaches.
pane.userTypeExitAt.toFixed()
// @ts-expect-error File-only sessions do not install the terminal sender.
pane.sendControl('input')
