const { copyFileSync, mkdirSync, rmSync } = require('node:fs')
const { join } = require('node:path')

// Only operate on the staged app. The Node-API prebuild and its OpenConsole
// runtime must stay together: conpty.node loads conpty/conpty.dll relative
// to itself. build/Release is already unpacked from ASAR by electron-builder.
module.exports = function prepareWindowsPty (pty, arch) {
  const source = join(pty, 'prebuilds', 'win32-' + arch)
  const release = join(pty, 'build', 'Release')
  mkdirSync(join(release, 'conpty'), { recursive: true })
  for (const file of [
    'conpty.node',
    'conpty_console_list.node',
    'conpty/conpty.dll',
    'conpty/OpenConsole.exe'
  ]) {
    copyFileSync(join(source, file), join(release, file))
  }
  // A later electron-rebuild would replace build/Release without restoring
  // the runtime. Keep other native dependencies eligible for rebuilding.
  rmSync(join(pty, 'binding.gyp'), { force: true })
  rmSync(join(pty, 'prebuilds'), { recursive: true })
}
