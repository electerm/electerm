import { isRestorableTerminalTab, shellName, sanitizeTerminalCwd } from './ssh-reload-state.ts'

import type { StoreTab } from '../../store/init-state'
import type { CommandTrackerAddon } from './command-tracker-addon'

export interface TerminalMetadata {
  localShell?: string
  startupQueue?: { shellType?: string | null, getLocalExec?(): { shell: string, args?: unknown } }
  cmdAddon?: Pick<CommandTrackerAddon, 'getCwd' | 'powerShellVersion'> | null
}

interface TerminalContext {
  type: string
  platform: 'unknown' | 'win32' | 'darwin' | 'linux'
  shell: string
  shellSource: 'unknown' | 'session' | 'config' | 'startup'
  shellVersion: string | null
  cwd: string | null
  executionMode: 'exec' | 'pty' | 'unknown'
}

// Reading status must never send a probe to a busy shell or a device CLI.
// The launch shell is a hint: a user can enter a nested shell at any time.
export function getTerminalContext (
  tab: Pick<StoreTab, 'host' | 'type'>,
  term: TerminalMetadata | undefined,
  platform: TerminalContext['platform']
): TerminalContext {
  const type = tab.type || (tab.host ? 'ssh' : 'local')
  const local = type === 'local' && !tab.host
  const queue = term?.startupQueue
  const tracker = term?.cmdAddon
  let shell = ''
  let shellSource: TerminalContext['shellSource'] = 'unknown'
  if (local) {
    shell = shellName(term?.localShell || queue?.getLocalExec?.()?.shell)
    if (shell) shellSource = term?.localShell ? 'session' : 'config'
  } else if (type === 'ssh' && queue?.shellType) {
    // SSH startup may fall back to sh when the server refuses exec.
    shell = queue.shellType
    shellSource = 'startup'
  }
  const powerShell = shell === 'powershell' || shell === 'pwsh'
  return {
    type,
    platform: local ? platform : 'unknown',
    shell: shell || 'unknown',
    shellSource,
    shellVersion: powerShell ? tracker?.powerShellVersion || null : null,
    cwd: sanitizeTerminalCwd(tracker?.getCwd?.()) || null,
    executionMode: type === 'ssh' ? 'exec' : isRestorableTerminalTab(tab) ? 'pty' : 'unknown'
  }
}
