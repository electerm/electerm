/**
 * post install script
 */
const { exec, rm } = require('shelljs')
const { existsSync, mkdirSync, readdirSync, readFileSync, copyFileSync } = require('fs')
const { resolve } = require('path')
const os = require('os')
const { initConfig } = require('./init-config')
const { createLocalEnv } = require('./create-local-env')

const root = resolve(__dirname, '../../..')
initConfig(root)
createLocalEnv(root)
require('./patch-novnc')(resolve(root, 'node_modules'))

const platform = os.platform()
const isWin = platform === 'win32'
// const rest = ''
if (isWin && process.env.CI) {
  exec('npm cache clear -f')
  exec('npm uninstall node-gyp -g')
  exec('npm install node-gyp -g')
}

// Remove optional native module that may fail to rebuild
try {
  // Check multiple potential locations for cpu-features
  const cpuFeaturesPaths = [
    resolve(__dirname, '../../../node_modules/cpu-features'),
    resolve(__dirname, '../../../work/app/node_modules/cpu-features')
  ]

  cpuFeaturesPaths.forEach(cpuFeaturesPath => {
    if (existsSync(cpuFeaturesPath)) {
      rm('-rf', cpuFeaturesPath)
      console.log('Removed optional module:', cpuFeaturesPath)
    }
  })
} catch (e) {
  console.warn('Failed to remove cpu-features:', e?.message || e)
}

// Keep electron-rebuild from recompiling RobotJS during cross-builds.
// RobotJS ships its own Node-API binaries.
rm('-f', resolve(__dirname, '../../../node_modules/robotjs/binding.gyp'))

// Quoted, because this resolves to an absolute path and is handed to a shell.
// An unquoted path containing a space is split into separate arguments, so the
// rebuild never runs on a checkout under e.g. C:\Users\me\Project Code\electerm.
exec(`"${resolve(__dirname, '../../../node_modules/.bin/electron-rebuild')}"`)

// electron-rebuild can recreate build/Release after node-pty's own
// postinstall has already copied the Windows ConPTY runtime into it.
if (isWin && ['x64', 'arm64'].includes(process.arch)) {
  const pty = resolve(__dirname, '../../../node_modules/node-pty')
  const release = resolve(pty, 'build/Release')
  const vendor = resolve(pty, 'third_party/conpty')
  // The Windows 7 build still uses a legacy node-pty without a vendored runtime.
  if (existsSync(resolve(release, 'conpty.node')) && existsSync(vendor)) {
    const [version] = readdirSync(vendor)
    const dest = resolve(release, 'conpty')
    mkdirSync(dest, { recursive: true })
    for (const name of ['conpty.dll', 'OpenConsole.exe']) {
      const from = resolve(vendor, version, 'win10-' + process.arch, name)
      const to = resolve(dest, name)
      // A running terminal may hold these files open across npm installs.
      if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) {
        copyFileSync(from, to)
      }
    }
  }
}
