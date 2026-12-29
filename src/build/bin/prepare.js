/**
 * Stage the production app after the renderer build.
 */
const fs = require('node:fs')
const { resolve } = require('node:path')
const { execSync } = require('node:child_process')
const { mkdir, rm } = require('shelljs')
const polyfills = require('./inject-polyfills')
const pack = require('../../../package.json')
const app = resolve('work/app')
const legacy = polyfills.electronMajorVersion() < polyfills.LEGACY_MAJOR
const isWin = process.platform === 'win32'

async function prepare () {
  const dir = 'dist/v' + pack.version
  rm('-rf', dir, 'dist/latest')
  mkdir('-p', dir, 'dist/latest', app)

  // Keep Vite's output, but never resolve dependencies from a previous stage.
  for (const file of fs.readdirSync(app)) {
    if (file !== 'assets') fs.rmSync(resolve(app, file), { recursive: true, force: true })
  }
  fs.cpSync('src/app', app, { recursive: true })
  rm('-f', 'work/app/user-config.json', 'work/app/localstorage.json', 'work/app/nohup.out',
    'work/app/assets/js/index*', 'work/app/assets/js/*.txt')
  polyfills.main()

  const manifest = { ...pack, devDependencies: { electron: pack.devDependencies.electron } }
  delete manifest.scripts
  delete manifest.standard
  delete manifest.engines
  if (legacy) {
    // Electron 22 workflows build with Node 16 and Vite 4, without Rolldown.
    if (isWin) delete manifest.dependencies['node-bash']
  } else {
    const { runtime, bundleApp } = require('./bundle-app')
    await bundleApp(app)
    manifest.dependencies = Object.fromEntries(runtime.map(name => [name, pack.dependencies[name]]))
  }

  fs.writeFileSync(resolve(app, 'package.json'), JSON.stringify(manifest, null, 2))
  if (fs.existsSync('package-lock.json')) {
    fs.copyFileSync('package-lock.json', resolve(app, 'package-lock.json'))
  }
  // Older npm versions ignore allowScripts. node-gyp-build checks ROBOTJS
  // to skip probing the build machine and compiling against its X11 headers.
  execSync('npm install --omit=dev', {
    cwd: app,
    stdio: 'inherit',
    env: { ...process.env, ROBOTJS: '1' }
  })
  rm('-rf', 'work/app/node_modules/.bin', 'work/app/node_modules/cpu-features', 'work/app/package-lock.json')
  // RobotJS ships Node-API binaries. Rebuilding it would require X11
  // development headers, even on targets where hosting is unavailable.
  fs.rmSync(resolve(app, 'node_modules/robotjs/binding.gyp'), { force: true })
  if (isWin && !legacy) {
    require('./prepare-windows-pty')(resolve(app, 'node_modules/node-pty'), process.arch)
  }
}

prepare().catch(err => {
  console.error(err)
  process.exitCode = 1
})
