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

// Keep paths out of PowerShell source and compare Unicode command lines in
// the registry itself. A moved installation or a missing verb can be repaired.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$root = [Microsoft.Win32.Registry]::CurrentUser
$entries = ConvertFrom-Json $env:ELECTERM_MENU_ENTRIES
$installed = $true
$present = $false
foreach ($entry in $entries) {
  $key = $entry.key
  if ($env:ELECTERM_MENU_ACTION -eq 'install') {
    $verb = $root.CreateSubKey($key)
    $verb.SetValue('', 'Open in Electerm')
    $verb.SetValue('Icon', $env:ELECTERM_MENU_ICON)
    $verb.CreateSubKey('command').SetValue('', $entry.command)
  } elseif ($env:ELECTERM_MENU_ACTION -eq 'uninstall') {
    $root.DeleteSubKeyTree($key, $false)
  }
  $verb = $root.OpenSubKey($key)
  if ($verb) { $present = $true }
  $cmd = $root.OpenSubKey($key + '\command')
  if (!$cmd -or $cmd.GetValue('') -ne $entry.command) { $installed = $false }
}
@{ installed = $installed; present = $present } | ConvertTo-Json -Compress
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
  const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    timeout: 20000,
    env: {
      ...process.env,
      ELECTERM_MENU_ACTION: action,
      ELECTERM_MENU_ENTRIES: JSON.stringify(menuEntries(exe)),
      ELECTERM_MENU_ICON: `"${exe}",0`
    }
  })
  return JSON.parse(stdout)
}

module.exports = { explorerContextMenu, menuEntries }
