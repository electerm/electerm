// A PTY merges stderr into stdout. Mark the output boundaries in the tab's
// shell, and let the shell evaluate the command. Windows PTY status is 0/1.
import { detectShellType } from './shell.ts'

interface PtyExecOptions {
  command: string
  marker: string
  shell?: string
  isWindows?: boolean
}

export function ptyExecShellKind (shell = '', isWindows = false) {
  if (!shell) return isWindows ? 'powershell' : 'posix'
  const kind = detectShellType(shell)
  return kind === 'powershell' || kind === 'cmd' ? kind : 'posix'
}

export function createPtyExecLine ({ command, marker, shell, isWindows }: PtyExecOptions) {
  const start = `${marker}S`
  const body = String(command ?? '')
  const kind = ptyExecShellKind(shell, isWindows)

  if (kind === 'powershell') {
    // A nested pipeline uses the current session and keeps exit inside the
    // invocation. Out-Default streams formatted objects to the host. Capture
    // $? on a fresh line so even a trailing comment leaves the marker intact.
    const script = body.replace(/['\u2018-\u201b]/g, '$&$&')
      .replace(/\r\n?/g, '\n')
      .replace(/\p{Cc}/gu, char => `' + [char]${char.charCodeAt(0)} + '`)
    // return leaves the inner block normally. Only exit skips the done flag.
    // Route errors to Out-Default as in the interactive host: capturing them
    // separately makes PS 5.1 report failure for native stderr on exit 0.
    return `& { Write-Output "${start}"; $__et = @{ok=$true; done=$false}; $__etCode = 1; ` +
      '$__etPS = [powershell]::Create("CurrentRunspace"); try { ' +
      `$null = $__etPS.AddScript('& { try { ${script}' + [char]10 + '} finally { $__et.ok = $? } }; $__et.done = $true', $true).AddCommand("Out-Default"); ` +
      '$__etPS.Commands.Commands[0].MergeMyResults("Error","Output"); $__etPS.Invoke(); ' +
      'if (!$__et.done) { $__et.ok = !$LASTEXITCODE }; ' +
      '$__etCode = [int](!$__et.ok) } catch { Write-Output $_.ToString() } ' +
      `finally { $__etPS.Dispose(); Write-Output ""; Write-Output ("${marker}E" + $__etCode) } }`
  }

  if (kind === 'cmd') {
    // ConPTY can drop an LF or submit a CR before the marker is sent.
    // Replacing newlines with & would also change when %variables% expand.
    const lines = body.split(/\r\n?|\n/).filter(line => line.trim())
    if (lines.length > 1) {
      throw new Error('cmd.exe PTY commands must fit on one line. Use & or && between statements.')
    }
    const commandLine = lines[0] || ''
    if (/\p{Cc}/u.test(commandLine)) {
      throw new Error('cmd.exe PTY input cannot contain control characters. Use spaces for indentation.')
    }
    // With /v:on the parent expands !NAME! after escaping, then the child
    // parses any operators in that value as commands.
    if (/!.*!/.test(commandLine)) {
      throw new Error('cmd.exe PTY cannot safely wrap paired exclamation marks. Use send_electerm_terminal_command for delayed expansion.')
    }
    // Only simple session changes need the parent shell. Run everything
    // else in a child so CALL, redirections or escapes cannot hide an EXIT
    // that would close the tab or consume the completion marker. Variable
    // expansion can itself introduce operators, even into a simple SET.
    const sessionChange = /^\s*@?[a-z]:\s*$/i.test(commandLine) ||
      /^\s*@?(?:set|cd|chdir|pushd|popd)(?:\s+(?:[^"&|<>^%!]|"[^"%!]*")*)?$/i.test(commandLine)
    let script = ''
    if (sessionChange) {
      script = `${commandLine}&`
    } else if (commandLine) {
      // Defer %NAME% (including %NAME:...% substitutions) to the child:
      // the parent expands variables before it removes carets, when the
      // escaped quotes cannot yet protect an ampersand in the value.
      const escaped = commandLine.replace(/[&|<>"^()%]/g, '^$&')
        .replace(/%(?=[^^])/g, '%^')
      script = `"%ComSpec%" /d /s /c ^"${escaped}^"&`
    }
    // IF ERRORLEVEL tests >=, so negative process statuses need the last
    // branch. Print the line break only after testing the status.
    const failure = `(echo.&echo ${marker}E1)`
    const success = `(echo.&echo ${marker}E0)`
    return `echo ${start} & ver >nul & ${script}` +
      `if errorlevel 1 ${failure} else if errorlevel 0 ${success} else ${failure}`
  }

  // Run in a subshell so commands like `exit`/`exec` cannot kill the outer
  // shell before the end sentinel is emitted; $? holds the subshell's code.
  // `:` is the no-op for a blank command, which an empty `( )` rejects.
  return `echo "${start}"; ( ${body.trim() ? body : ':'} ); echo "${marker}E$?"`
}

// A shell started manually inside a POSIX tab may print True/False.
export function createPtyExitMatcher (marker: string) {
  const escaped = String(marker).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escaped}E(-?\\d+|True|False)$`, 'i')
  return function (line?: string | null) {
    const m = re.exec(String(line == null ? '' : line).trim())
    if (!m) {
      return null
    }
    const value = m[1]
    if (/^-?\d+$/.test(value)) {
      return parseInt(value, 10)
    }
    return /^true$/i.test(value) ? 0 : 1
  }
}
