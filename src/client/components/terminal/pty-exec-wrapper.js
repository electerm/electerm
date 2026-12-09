/**
 * Sentinel wrapper for `execute_electerm_command` in PTY mode (issue #4946).
 *
 * The command is typed into the tab's shell wrapped so that the shell prints a
 * start sentinel, then the command's output, then an end sentinel carrying the
 * exit status. The caller polls the terminal buffer for the end sentinel and
 * cuts the output between the two marks.
 *
 * The wrapper has to match the shell that owns the tab. A POSIX subshell with
 * `$?` typed into PowerShell or cmd.exe prints no end sentinel that can be
 * matched, so the call waits out its whole timeout and returns `timedOut`
 * while the output is already on screen. Each branch below uses what that
 * shell accepts for a *multi-statement* command and for the exit status:
 *
 * - POSIX (`bash`/`zsh`/`sh`/...): `( ... )` keeps `exit` from taking the tab
 *   down, and `$?` reports the subshell's status.
 * - PowerShell: `;` already separates statements and `( ... )` does not (a
 *   parenthesised command list is a parse error), so the command runs directly
 *   inside `try`, whose `catch` keeps a terminating error from aborting the
 *   rest of the line and losing the end sentinel. `$?` is read right after the
 *   command — it describes the *last* statement, and a scriptblock call such
 *   as `& { ... }` always looks successful. `$LASTEXITCODE` is reset first so
 *   a native exit code can only come from this command.
 * - cmd.exe: `&` chains the statements and `if errorlevel` is evaluated when it
 *   runs. `%ERRORLEVEL%` cannot be used: cmd expands `%...%` for the whole
 *   line before anything on it executes, so it would report the status left by
 *   the *previous* command. As in POSIX, the status is that of the last
 *   statement, and only 0 vs nonzero can be reported.
 *
 * Known limits, shared by all branches: the appended statements live on the
 * command's own line, so a trailing `#` comment in the command swallows them —
 * the shell then waits for the rest of an unterminated block (the tab sits at a
 * continuation prompt until Ctrl+C) and the command never runs. `exit` ends the
 * whole tab in PowerShell and cmd.exe, where POSIX has a subshell to absorb it.
 * In cmd.exe a body that itself ends in an `if ... (...) else (...)` or starts
 * with `rem` also takes the trailing `&` with it.
 */

import { detectShellType } from './shell.js'

// Which shell family owns the tab: 'posix' | 'powershell' | 'cmd'.
// `shell` is the executable this session spawned (`term.localShell`, bookmark
// applied) or the configured one; '' means "there is no name for this shell".
// `isWindows` must only be set for a *local* Windows tab: it selects the
// platform default (Windows PowerShell), which is wrong for a remote login
// shell or a device CLI that also report an empty `shell`.
export function ptyExecShellKind (shell = '', isWindows = false) {
  const raw = String(shell || '').trim().replace(/^"|"$/g, '')
  if (!raw) {
    // The Windows default is Windows PowerShell (default-setting.js
    // execWindows), so an unset shell there is not POSIX.
    return isWindows ? 'powershell' : 'posix'
  }
  const kind = detectShellType(raw)
  return kind === 'powershell' || kind === 'cmd' ? kind : 'posix'
}

/**
 * One line, ready for `runQuickCommand` (which appends the single `\r`).
 */
export function createPtyExecLine ({ command, marker, shell = '', isWindows = false }) {
  const start = `${marker}S`
  const body = String(command == null ? '' : command)
  const kind = ptyExecShellKind(shell, isWindows)

  if (kind === 'powershell') {
    // A trailing `;` would leave `;;` in front of our own statement.
    const script = body.replace(/[;\s]+$/, '') || '$null'
    // A successful cmdlet leaves an earlier native failure in $LASTEXITCODE.
    // Read $? first. Keep diagnostics inside the markers, and start the end
    // marker on a fresh line even after Write-Host -NoNewline.
    return 'Write-Output "' + start + '"; ' +
      '$global:LASTEXITCODE = 0; ' +
      `try { ${script}; $__etOk = $?; ` +
      '$__etEc = if ($__etOk) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 } ' +
      '} catch { $__etEc = 1; Write-Output $_.ToString() }; ' +
      `Write-Output ""; Write-Output ("${marker}E" + $__etEc)`
  }

  if (kind === 'cmd') {
    // `&` (not `&&`) so the sentinel is printed even when the command fails.
    // `ver >nul` clears ERRORLEVEL first: an `echo`-like builtin leaves it
    // untouched, so a stale 1 from an earlier command would be reported as
    // this command's failure.
    const script = body.trim() ? `${body} & ` : ''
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

/**
 * Matcher for the end sentinel line, returning the exit code or null.
 *
 * PowerShell reports `$?` as True/False when the wrapper did not match the
 * shell that is actually running (a `powershell` typed by hand inside a bash
 * tab, for example): accept those as 0/1 so a wrong guess degrades to a
 * boolean status instead of a full timeout. A negative code is a native
 * process that crashed (PowerShell reports those below zero).
 */
export function createPtyExitMatcher (marker) {
  const escaped = String(marker).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${escaped}E(-?\\d+|True|False)$`, 'i')
  return function (line) {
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
