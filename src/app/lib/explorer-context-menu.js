const { execFile } = require('child_process')
const { win32: path } = require('path')
const { promisify } = require('util')

function menuEntries (exe) {
  // A drive root ends in a backslash, which would escape the closing quote
  // in a Windows command line. The extra path component keeps it literal.
  return [
    ['Directory', '%1'],
    ['Directory\\Background', '%V']
  ].map(([target, folder]) => ({
    key: `Software\\Classes\\${target}\\shell\\Electerm.OpenHere`,
    command: `"${exe}" --tp local --init-folder "${folder}\\."`
  }))
}

// Windows 7 ships PowerShell 2 without JSON cmdlets. Pass each path as data
// and compare Unicode command lines here so only an ASCII status crosses stdout.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$root = [Microsoft.Win32.Registry]::CurrentUser
$entries = @{
  $env:ELECTERM_FOLDER_KEY = $env:ELECTERM_FOLDER_COMMAND
  $env:ELECTERM_BACKGROUND_KEY = $env:ELECTERM_BACKGROUND_COMMAND
}
$installed = $true
$present = $false
foreach ($key in $entries.Keys) {
  if ($env:ELECTERM_MENU_ACTION -eq 'install') {
    $verb = $root.CreateSubKey($key)
    $verb.SetValue('', 'Open in Electerm')
    $verb.SetValue('Icon', $env:ELECTERM_MENU_ICON)
    $cmd = $verb.CreateSubKey('command')
    $cmd.SetValue('', $entries[$key])
  } elseif ($env:ELECTERM_MENU_ACTION -eq 'uninstall') {
    $verb = $root.OpenSubKey($key)
    if ($verb) {
      $verb.Close()
      $root.DeleteSubKeyTree($key)
    }
  }
  $verb = $root.OpenSubKey($key)
  if ($verb) { $present = $true }
  $cmd = $root.OpenSubKey($key + '\command')
  if (!$cmd -or $cmd.GetValue('') -ne $entries[$key]) { $installed = $false }
}
if ($installed) { 'installed' } elseif ($present) { 'stale' } else { 'absent' }
`

async function explorerContextMenu (action, packaged, {
  platform = process.platform,
  exe = process.execPath,
  run = promisify(execFile)
} = {}) {
  // In development the executable is Electron itself.
  if (platform !== 'win32' || !packaged) return null
  if (!['status', 'install', 'uninstall'].includes(action)) throw new Error('Invalid context menu action')
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const [folder, background] = menuEntries(exe)
  const pending = run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    timeout: 20000,
    env: {
      ...process.env,
      ELECTERM_MENU_ACTION: action,
      ELECTERM_FOLDER_KEY: folder.key,
      ELECTERM_FOLDER_COMMAND: folder.command,
      ELECTERM_BACKGROUND_KEY: background.key,
      ELECTERM_BACKGROUND_COMMAND: background.command,
      ELECTERM_MENU_ICON: `"${exe}",0`
    }
  })
  // PowerShell 2 can print the result and then wait for EOF on redirected stdin.
  pending.child.stdin.end()
  const { stdout } = await pending
  const status = stdout.trim()
  if (!['installed', 'stale', 'absent'].includes(status)) throw new Error('Unexpected context menu status')
  return { installed: status === 'installed', present: status !== 'absent' }
}

module.exports = { explorerContextMenu, menuEntries }
