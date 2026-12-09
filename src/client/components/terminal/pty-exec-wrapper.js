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
 * - PowerShell: capture `$?` inside the script block, before invoking the
 *   block can mask a failed cmdlet. The caller prints the end marker even
 *   when the script returns early or throws.
 * - cmd.exe: `&` chains the statements and `if errorlevel` is evaluated when it
 *   runs. `%ERRORLEVEL%` cannot be used: cmd expands `%...%` for the whole
 *   line before anything on it executes, so it would report the status left by
 *   the *previous* command. As in POSIX, the status is that of the last
 *   statement, and only 0 vs nonzero can be reported.
 *
 * A trailing POSIX comment can swallow the end of the subshell. Top-level
 * PowerShell exit returns a status. cmd.exe control statements run in a child
 * shell, so their environment changes are local to the command.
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
    // Parse inside try so syntax errors produce a diagnostic and a marker.
    // PowerShell treats smart quotes as delimiters too. A finally block
    // reads $? even on return. A newline ends any trailing comment.
    // Keep PSReadLine from interpreting embedded controls as keystrokes
    // (in particular, tab completion on indented lines).
    const script = body.replace(/['\u2018-\u201b]/g, '$&$&')
      .replace(/\r\n?/g, '\n')
      .replace(/\p{Cc}/gu, char => `' + [char]${char.charCodeAt(0)} + '`)
    // A later statement may explicitly check the previous native result.
    const resetNative = /LASTEXITCODE/i.test(body) ? '' : '$global:LASTEXITCODE = 0; '
    // A failed cmdlet leaves $LASTEXITCODE untouched. Track the statement
    // that runs, including early returns and conditional branches. Insert
    // from right to left to preserve parser offsets. Leave statements that
    // read $? alone because the tracking assignment would change its value.
    return 'Write-Output "' + start + '"; ' +
      resetNative + '$__etEc = 1; ' +
      `try { $__etSrc = 'try { ${script}' + [char]10 + '} finally { $__etOk = $? }'; ` +
      '$__etSteps = [scriptblock]::Create($__etSrc).Ast.EndBlock.Statements[0].Body.FindAll({ param($n) ' +
      '$n.Parent -is [Management.Automation.Language.StatementBlockAst] -and ' +
      '$n.GetType().Name -in "PipelineAst","PipelineChainAst","ReturnStatementAst","AssignmentStatementAst","ExitStatementAst" }, $false); ' +
      '$__etExit = $null; $__etIndex = -1; for ($__etI = $__etSteps.Count - 1; $__etI -ge 0; $__etI--) { ' +
      '$__etSpan = $__etSteps[$__etI].Extent; ' +
      // In a dot-sourced block, exit would close the interactive tab. Only
      // replace actual exit statements, leaving native arguments like
      // `cmd /c exit 7` and strings untouched.
      'if ($__etSteps[$__etI] -is [Management.Automation.Language.ExitStatementAst]) { ' +
      '$__etArg = $__etSteps[$__etI].Pipeline; ' +
      "$__etValue = if ($__etArg) { $__etArg.Extent.Text } else { '0' }; " +
      '$__etSrc = $__etSrc.Remove($__etSpan.StartOffset, $__etSpan.Text.Length).Insert(' +
      "$__etSpan.StartOffset, '$__etExit = [int](' + $__etValue + '); return'); continue }; " +
      "if ($__etSpan.Text.Contains('$?')) { continue }; " +
      "$__etPrefix = '$__etIndex=' + $__etI + '; '; " +
      // A failed && chain can skip a native command entirely. Give the chain
      // a fresh status unless the script uses the previous native code.
      `if ($__etSteps[$__etI].GetType().Name -eq "PipelineChainAst") { $__etPrefix += '${resetNative}' }; ` +
      '$__etSrc = $__etSrc.Insert($__etSpan.StartOffset, $__etPrefix) }; ' +
      '$__etRun = [scriptblock]::Create($__etSrc); ' +
      // An exit inside a nested script block cannot return from the outer
      // command. Detect it before running any part of the script.
      'if ($__etRun.Ast.Find({ param($n) $n -is [Management.Automation.Language.ExitStatementAst] }, $true)) ' +
      "{ throw 'Nested PowerShell exit is unsupported in PTY commands' }; " +
      '. $__etRun; $__etEc = if ($null -ne $__etExit) { $__etExit } ' +
      'elseif ($__etOk) { 0 } ' +
      'elseif (!$LASTEXITCODE) { 1 } ' +
      'elseif ($__etIndex -lt 0) { $LASTEXITCODE } ' +
      'else { $__etLast = $__etSteps[$__etIndex]; ' +
      // A failed || chain ran its right side. A native process can appear
      // at either end of a pipeline or inside a conditional or return.
      'if ($__etLast.GetType().Name -eq "PipelineChainAst" -and $__etLast.Operator -eq "OrOr") ' +
      '{ $__etLast = $__etLast.RhsPipeline }; ' +
      '$__etNative = $__etLast.Find({ param($node) ' +
      'if ($node -isnot [Management.Automation.Language.CommandAst]) { return $false }; ' +
      '$name = $node.GetCommandName(); if (!$name) { return $true }; ' +
      '$info = $ExecutionContext.InvokeCommand.GetCommand($name, "All"); ' +
      'if ($info -is [Management.Automation.AliasInfo]) { $info = $info.ResolvedCommand }; ' +
      '$info -isnot [Management.Automation.CmdletInfo] }, $false); ' +
      'if ($__etNative) { $LASTEXITCODE } else { 1 } } ' +
      '} catch { $__etEc = 1; Write-Output $_.ToString() } ' +
      // break/continue can unwind the entire input without entering catch.
      `finally { Write-Output ""; Write-Output ("${marker}E" + $__etEc) }`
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
    // `&` (not `&&`) so the sentinel is printed even when the command fails.
    // `ver >nul` clears ERRORLEVEL first: an `echo`-like builtin leaves it
    // untouched, so a stale 1 from an earlier command would be reported as
    // this command's failure.
    // IF, FOR, REM and labels can swallow or repeat everything after '&'. Let a
    // child cmd parse those lines, escaping one level of cmd metacharacters
    // so literal parentheses and quoted arguments reach it intact. Ordinary
    // commands run in the tab, with no extra space appended to SET values.
    const control = /(?:^|[&|(])\s*@?\s*(?::|(?:if|for|rem|exit)\b)/i.test(commandLine)
    // cmd accepts unmatched quotes as data. An open quote or pending
    // escape would turn our separator and status check into literal text.
    const openQuote = (commandLine.match(/"/g) || []).length % 2 === 1
    let script = ''
    if (control || openQuote || /\^"|[&^]\s*$/.test(commandLine)) {
      // Defer %NAME% (including %NAME:...% substitutions) to the child:
      // the parent expands variables before it removes carets, when the
      // escaped quotes cannot yet protect an ampersand in the value.
      const escaped = commandLine.replace(/[&|<>"^()%]/g, '^$&')
        .replace(/%(?=[^^])/g, '%^')
      script = `cmd /d /s /c ^"${escaped}^"&`
    } else if (commandLine) {
      script = `${commandLine}&`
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
