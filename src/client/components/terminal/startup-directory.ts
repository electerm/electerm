import { isRestorableTerminalTab } from './ssh-reload-state.ts'
import type { StartupHost } from '../../types/terminal-startup'

interface StartupDirectoryOptions {
  tab?: Partial<StartupHost['props']['tab']>
  config?: StartupHost['props']['config']
  local?: boolean
  restorable?: boolean
  initFolder?: string
}

/**
 * The directory a terminal session should start in.
 *
 * Both the session request (`mixins/term-socket.ts`, where a local pty is
 * spawned) and the startup queue (`startup-queue.ts`, which types a `cd` when
 * the shell cannot be spawned in that directory) must answer this the same
 * way. A second, slightly different fallback order is how a restored session
 * ends up spawning in the bookmark directory and then moving - or, worse,
 * moving the local shell to the *remote* bookmark directory.
 *
 * A local tab answers only to local fields; `startDirectory` belongs to the
 * far side of an ssh/telnet/serial tab. The reload cwd is only consulted when
 * the user enabled session restore, and it is passed to the local server as a
 * plain directory - the serialized screen and other reload state stay in the
 * renderer.
 *
 * @param {object} options
 * @param {object} [options.tab] - the profile-applied tab
 * @param {object} [options.config]
 * @param {boolean} [options.local]
 * @param {boolean} [options.restorable] - defaults to the tab type
 * @param {string} [options.initFolder] - the CLI `--init-folder`
 * @returns {string}
 */
export function getStartupDirectory ({
  tab = {},
  config = {},
  local = false,
  restorable,
  initFolder = ''
}: StartupDirectoryOptions = {}) {
  const canRestore = restorable === undefined
    ? isRestorableTerminalTab(tab)
    : !!restorable
  const restored = config.restoreTerminalSessionOnReload && canRestore
    ? tab._reloadState?.cwd
    : ''
  const configured = local
    ? tab.startDirectoryLocal ||
      config.startDirectoryLocal ||
      initFolder
    : tab.startDirectory
  return restored || configured || ''
}

export default getStartupDirectory
