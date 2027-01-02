import type { StartupHost, StartupSubmissions } from '../../types/terminal-startup'
import type { DataId } from '../../common/bookmark-types'
import { getTerminalRef } from '../common/ref.ts'
import { probeAccountShell } from './shell-detect.ts'
import { shellName } from './ssh-reload-state.ts'

export type PromptSession = Pick<StartupHost,
  'attachAddon' | 'cmdAddon' | 'isTelnet' | 'isSerial' | 'onClose' | 'onZmodem' |
  'term' | 'state' | 'startupQueue'> & { props: { tab: { id: DataId } } }

export interface PromptOptions {
  afterExpect?: boolean
  duringStartup?: boolean
  submissions?: StartupSubmissions | null
}

const posixShells = new Set(['bash', 'zsh', 'sh', 'ash', 'dash', 'fish'])
const accountShells = new WeakMap<object, ReturnType<typeof probeAccountShell> | null>()
const devicePrompt = /^(?:<[a-z\d][\w.-]*>|[a-z\d][\w.-]*(?:\([\w.-]+\))?[>#])$/i
const loginChallenge = /^<?(?:login|username|password|passphrase|passcode|pin|otp|mfa|2fa|token)[>#]$/i

const userHost = /^(?:\[[\p{L}\p{M}\p{N}_.-]+@[\p{L}\p{M}\p{N}_.-]+ [\p{L}\p{M}\p{N}_.~ /-]+\]|[\p{L}\p{M}\p{N}_.-]+@[\p{L}\p{M}\p{N}_.-]+(?:[ :][\p{L}\p{M}\p{N}_.~ /-]*)?)$/u

function isShellPrompt (session: PromptSession, line: string | undefined, shell: string, afterExpect = false) {
  if (!line) return false
  if (!posixShells.has(shell) && !['cmd', 'powershell', 'pwsh'].includes(shell)) return false
  const tracked = session.cmdAddon?.hasShellIntegration?.()
  const atTrackedPrompt = tracked && session.cmdAddon?.isAtTrackedPrompt(line)
  // A nested shell reached by Expect may not inherit shell integration.
  if (tracked && !atTrackedPrompt && !afterExpect) return false
  if (shell === 'powershell' || shell === 'pwsh') {
    return /^PS (?:[A-Za-z]:[\\/]|\/)[^<>]*>$/.test(line)
  }
  if (shell === 'cmd') return /^[A-Za-z]:\\[^<>]*>$/.test(line)
  if (atTrackedPrompt && ['bash', 'zsh', 'fish'].includes(shell)) return true
  // Match the prompt prefix and terminator separately so an interactive
  // program's 'postgres=#', 'router#' or bare continuation '>' cannot pass.
  const ending = line.slice(-1)
  const prefix = line.slice(0, -1).trimEnd()
  if (ending === '>') return shell === 'fish' && userHost.test(prefix)
  if (!'#$%❯'.includes(ending)) return false
  return !prefix || userHost.test(prefix) ||
    /^(?:ba|z|da|a)?sh(?:-[\d.]+)?$/.test(prefix) ||
    (ending === '%' && /^[\p{L}\p{M}\p{N}_.-]+$/u.test(prefix)) ||
    (ending === '$' && /^[\p{L}\p{M}\p{N}_.-]+:[\p{L}\p{M}\p{N}_.~/-]+ [\p{L}\p{M}\p{N}_.-]+$/u.test(prefix))
}

function promptLine (session: PromptSession, afterExpect = false, duringStartup = false, previousPrompt = '') {
  const addon = session?.attachAddon
  if (!addon || session.onClose || session.onZmodem || session.state?.sessionStopped ||
      addon.disposed || addon.socket?.readyState !== 1 || addon.socket.moving || addon.socket.attached === false ||
      !addon.hasReceivedInitialData || addon.outputSuppressed ||
      (!afterExpect && !duringStartup && session.startupQueue?.running) ||
      addon._bufferChars || addon._pendingWrite || addon._pendingInputUnknown || addon._awaitingOutput ||
      addon._lastInputTime > addon.getLastOutputTime() ||
      addon._lineHasUnsubmittedInput() || (!afterExpect && session.cmdAddon?.currentCommand)) return ''

  const buffer = session.term?.buffer?.active
  if (buffer?.type !== 'normal') return ''
  let index = buffer.baseY + buffer.cursorY
  let row = buffer.getLine(index)
  if (!row || row.translateToString(true, buffer.cursorX)) return ''
  let text = row.translateToString(true, 0, buffer.cursorX).trimEnd()
  if (!row.isWrapped) return text

  // A resize can wrap the prompt of a shell without integration. Only an
  // exact match to the previous prompt can finish a command this way.
  // Starting a command still requires a single unwrapped row.
  while (row.isWrapped) {
    if (!previousPrompt || index === 0 || text.length > previousPrompt.length) return ''
    const startsWide = row.getCell(0)?.getWidth() === 2
    row = buffer.getLine(--index)
    if (!row) return ''
    // xterm leaves a blank cell when a wide glyph won't fit. An actual
    // space has characters, and the second cell of a wide glyph has width 0.
    const last = row.getCell(row.length - 1)
    const padding = startsWide && last?.getWidth() === 1 && last.getChars() === ''
    text = row.translateToString(false, 0, padding ? row.length - 1 : row.length) + text
  }
  return text === previousPrompt ? text : ''
}

async function getAccountShell (connection: object, pid: string) {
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

function isInteractiveArgument (shell: string, arg: unknown) {
  if (typeof arg !== 'string') return false
  if (posixShells.has(shell)) return ['-i', '-l', '--login'].includes(arg)
  if (shell === 'cmd') return arg.toLowerCase() === '/d'
  return ['-nologo', '-noprofile'].includes(arg.toLowerCase())
}

export async function getIdleShellInfo (tabId: DataId, { afterExpect = false, duringStartup = false } = {}) {
  const session = getTerminalRef(tabId)
  if (!session?.attachAddon) return
  let line = promptLine(session, afterExpect, duringStartup)
  if (!line) return
  let shell = ''
  if (session.isLocal()) {
    const exec = session.startupQueue.getLocalExec()
    // A shell executable launched with a script can draw an unrelated prompt.
    shell = shellName(exec.shell)
    if (!Array.isArray(exec.args) || !exec.args.every(arg => isInteractiveArgument(shell, arg))) return
  } else if (session.isSsh() && session.pid) {
    const { attachAddon, pid } = session
    shell = await getAccountShell(attachAddon, pid)
    if (getTerminalRef(tabId) !== session || session.attachAddon !== attachAddon || session.pid !== pid) return
    line = promptLine(session, afterExpect, duringStartup)
  }
  if (!isShellPrompt(session, line, shell, afterExpect)) return
  // PowerShell runs on both platforms. Its validated prompt shows either
  // a drive-qualified directory or a Unix path, independent of the client OS.
  const windowsPaths = shell === 'cmd' ||
    ((shell === 'pwsh' || shell === 'powershell') && /^PS [A-Za-z]:/.test(line))
  const commandFinished = () => isShellPrompt(session, promptLine(session, false, false, line), shell)
  return { shell, windowsPaths, commandFinished }
}

export async function getIdleShellType (tabId: DataId, options?: PromptOptions) {
  return (await getIdleShellInfo(tabId, options))?.shell || ''
}

// The current prompt may still belong to cd or another earlier submission.
// Check distinct rendered rows so split writes, coalesced replies and redraws
// of the same prompt are counted alike. Only integration reuses the first row.
function hasReturnedPrompts (session: PromptSession, submissions: PromptOptions['submissions'], shell: string) {
  if (!submissions || submissions.count < 2) return true
  let { count } = submissions
  const row = submissions.marker?.line
  const buffer = session.term?.buffer?.active
  if (!buffer || row === undefined || row < 0) return false
  const current = buffer.baseY + buffer.cursorY
  const prompt = buffer.getLine(current)?.translateToString(true).trimEnd()
  if (!prompt) return false
  const first = submissions.repaint ? row : row + 1
  for (let i = current - 1; i >= first; i--) {
    const line = buffer.getLine(i)
    if (!line || line.isWrapped) continue
    const text = line.translateToString(true)
    // A buffered cd can change the cwd in the prompt. Recognize the
    // previous prefix separately from the command echoed on that line.
    const prefix = text.match(/^[^#$%❯>]*[#$%❯>]/u)?.[0]
    if ((text.startsWith(prompt) || isShellPrompt(session, prefix, shell, true)) && --count === 1) return true
  }
  return false
}

export async function hasStartupPrompt (session: PromptSession, options?: PromptOptions) {
  if (session.isTelnet?.() || session.isSerial?.()) {
    // Raw consoles can return to a device CLI or a shell after login.
    const line = promptLine(session, false, options?.duringStartup)
    return (isShellPrompt(session, line, 'sh') || (devicePrompt.test(line) && !loginChallenge.test(line))) &&
      hasReturnedPrompts(session, options?.submissions, 'sh')
  }
  const shell = await getIdleShellType(session.props.tab.id, options)
  return !!shell && hasReturnedPrompts(session, options?.submissions, shell)
}
