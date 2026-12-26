const { dirname, join, normalize, resolve, sep } = require('node:path')
const { copyFileSync } = require('node:fs')
const { globSync } = require('tinyglobby')

// Native addons, runtime locale files, platform helpers and SSH's adjacent WASM.
// Share iconv-lite with SSH instead of embedding a second copy.
const runtime = [
  'node-pty', 'serialport', 'font-list', '@electerm/electerm-locales',
  '@electerm/ssh2', 'iconv-lite'
]
const external = ['electron', 'original-fs', 'robotjs', ...runtime]

const untouched = [
  // Patched after preparation by AppImage, ppc64le and per-target builds.
  'lib/install-src.js', 'lib/create-app.js', 'lib/create-window.js', 'lib/single-instance.js',
  // Resolve the packaged manifest and dynamically selected session at runtime.
  'common/runtime-constants.js', 'server/session.js'
]

async function bundleApp (dir) {
  const { build } = await import('rolldown')
  const src = resolve(__dirname, '../../app')
  const files = globSync('**/*.js', { cwd: src, ignore: untouched })
  const input = Object.fromEntries(files.map(file => [file.slice(0, -3), join(src, file)]))

  // Keep app-relative requires and entry names intact. Workers, widgets and
  // migrations load by filename, and modules rely on __dirname and lazy require.
  // Rolldown bundles npm imports and splits shared dependencies across entries.
  await build({
    input,
    platform: 'node',
    external (id, importer) {
      if (id.startsWith('.') && importer && normalize(importer).startsWith(src + sep)) return true
      return external.some(name => id === name || id.startsWith(name + '/'))
    },
    onLog (level, log, handler) {
      // A missing package would otherwise become a runtime require absent
      // from the reduced manifest.
      handler(log.code === 'UNRESOLVED_IMPORT' ? 'error' : level, log)
    },
    output: {
      dir,
      format: 'cjs',
      entryFileNames: '[name].js',
      chunkFileNames: 'lib/vendor-[hash].js',
      minify: true
    }
  })

  // The updater copies these scripts from its own __dirname at runtime.
  const updater = dirname(require.resolve('@electerm/updater'))
  for (const file of ['install.sh', 'install.ps1', 'launch.ps1']) {
    copyFileSync(join(updater, file), join(dir, 'lib', file))
  }
}

module.exports = { runtime, bundleApp }
