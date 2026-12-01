import { refs } from '../common/ref.js'
import { probeAccountShell } from './shell-detect.js'
import { isShellPrompt, localShellAtPrompt, promptLine } from './shell-prompt.js'

const accountShells = new WeakMap()

async function getAccountShell (connection, pid) {
  const cached = accountShells.get(connection)
  if (cached) return cached
  const probe = probeAccountShell(pid)
  accountShells.set(connection, probe)
  const shell = await probe
  // A null entry allows one later retry after a transient failure. Concurrent
  // callers share each probe; a second failure lasts until reconnection.
  if (!shell && cached === undefined) accountShells.set(connection, null)
  return shell
}

export async function getIdleShellType (tabId) {
  const session = refs.get('term-' + tabId)
  if (!session || session.startupQueue?.running) return ''
  if (session.isLocal()) return localShellAtPrompt(session)
  if (!session.isSsh() || !session.pid || !promptLine(session)) return ''
  const { attachAddon, pid } = session
  const shell = await getAccountShell(attachAddon, pid)
  if (refs.get('term-' + tabId) !== session || session.attachAddon !== attachAddon ||
      session.pid !== pid || session.startupQueue?.running) return ''
  return isShellPrompt(session, promptLine(session), shell) ? shell : ''
}
