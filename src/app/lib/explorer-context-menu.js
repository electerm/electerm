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

async function explorerContextMenu (action, packaged, {
  platform = process.platform,
  exe = process.execPath,
  run = promisify(execFile)
} = {}) {
  // In development the executable is Electron itself.
  if (platform !== 'win32' || !packaged) return null
  if (!['status', 'install', 'uninstall'].includes(action)) throw new Error('Invalid context menu action')
  const reg = path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'reg.exe')
  const exec = (...args) => run(reg, args, { windowsHide: true, timeout: 10000 })

  // Let reg.exe compare Unicode values directly. Its redirected output uses
  // the system code page, which may not represent the install path.
  async function query (key, ...args) {
    try {
      await exec('query', key, ...args)
      return true
    } catch (err) {
      if (err.code === 1) return false
      throw err
    }
  }

  let installed = true
  let present = false
  for (const entry of menuEntries(exe)) {
    const key = 'HKCU\\' + entry.key
    const command = key + '\\command'
    if (action === 'install') {
      await exec('add', key, '/ve', '/d', 'Open in Electerm', '/f')
      await exec('add', key, '/v', 'Icon', '/d', `"${exe}",0`, '/f')
      await exec('add', command, '/ve', '/d', entry.command, '/f')
    } else if (action === 'uninstall' && await query(key)) {
      await exec('delete', key, '/f')
    }
    if (await query(key)) {
      present = true
      if (!await query(command, '/f', entry.command, '/d', '/e')) installed = false
    } else {
      installed = false
    }
  }
  return { installed, present }
}

module.exports = { explorerContextMenu, menuEntries }
