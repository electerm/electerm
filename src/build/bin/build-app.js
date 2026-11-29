// Bundle private, eagerly required helpers into their caller in the packaged app.
// Keep the same directory so native require(), __dirname and asset paths still work.
const fs = require('fs')
const path = require('path')
const { parse } = require('acorn')
const { simple } = require('acorn-walk')
const { rollup } = require('rollup')
const commonjs = require('@rollup/plugin-commonjs')

const root = path.resolve(__dirname, '../../..')
const appSource = path.join(root, 'src/app')
const destination = path.join(root, 'work/app')

// Opt in helpers, since some files have callers outside the JS import graph:
// Electron preloads, forked workers, session types, widgets, migrations, and
// files patched by the platform packagers all need their original filenames.
const groups = {
  'lib/custom-require': ['npm'],
  'lib/ipc': [
    'ai', 'ai-format', 'check-host', 'desktop-common-host', 'desktop-documents',
    'desktop-session-host', 'dialog-last-dir', 'font-list', 'init-app', 'init-data',
    'init-server', 'ipc-sync', 'iterm-theme', 'locales', 'menu', 'native-rdp-win',
    'open-file-with-editor', 'serial-port', 'shortcut', 'ssh-config', 'storage-key',
    'user-config-controller', 'watch-file'
  ],
  'server/server': [
    'desktop-common', 'desktop-session-proxy', 'dispatch-center', 'fetch', 'fs',
    'session-process', 'sync', 'terminal-api', 'webdav-sync'
  ],
  'server/session-base': ['session-log', 'structured-clone-shim'],
  'server/session-ftp': ['ftp-client', 'ftp-file'],
  'server/session-rdp': ['rdp-proxy'],
  'server/session-serial': ['serial-view'],
  'server/session-server': [
    'ftp-transfer', 'session-api', 'session-port-socket', 'session-worker-parent',
    'terminal-port-socket', 'trzsz', 'xmodem', 'zmodem'
  ],
  'server/session-sftp': ['sftp-file'],
  'server/session-spice': ['spice-proxy'],
  'server/session-ssh': ['ssh-tunnel', 'ssh-tunnel-manager'],
  'server/session-ssh/connect': ['handshake'],
  'server/session-ssh/hops': ['discovery-io'],
  'server/session-telnet': ['telnet'],
  'upgrade/db-defaults': ['default-local-bookmarks', 'default-quick-commands'],
  'upgrade/index': ['init-db', 'version-upgrade'],
  'widgets/load-widget': ['ai-config', 'api', 'api-entry', 'require-guard']
}

function listFiles (dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? listFiles(file) : [file]
  })
}

function planBundles (source, files) {
  const callers = new Map()
  const candidates = new Map()
  for (const [id, names] of Object.entries(groups)) {
    const entry = path.join(source, id + '.js')
    const members = names.map(name => path.join(path.dirname(entry), name + '.js'))
    candidates.set(entry, members)
    for (const file of members) callers.set(file, [])
  }
  for (const file of files.filter(f => f.endsWith('.js'))) {
    const ast = parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest' })
    // Only a direct initializer at program scope is unconditionally evaluated.
    // A require in a callback, branch, try block or getter stays on disk.
    const eager = new Set(ast.body.flatMap(statement =>
      statement.type === 'VariableDeclaration' ? statement.declarations.map(d => d.init) : []
    ))
    function reference (arg, unconditional) {
      const id = arg?.type === 'TemplateLiteral' && arg.expressions.length === 0
        ? arg.quasis[0].value.cooked
        : arg?.value
      if (typeof id !== 'string' || !id.startsWith('.')) return
      const target = path.resolve(path.dirname(file), id)
      const uses = callers.get(target) || callers.get(target + '.js') || callers.get(path.join(target, 'index.js'))
      if (uses) uses.push({ file, unconditional })
    }
    simple(ast, {
      CallExpression (node) {
        if (node.callee.name === 'require') reference(node.arguments[0], eager.has(node))
        if (node.callee.object?.name === 'require' || node.callee.property?.name === 'require') {
          reference(node.arguments[0], false)
        }
      },
      ImportExpression (node) { reference(node.source, false) }
    })
  }

  const bundles = new Map()
  for (const [entry, candidatesForEntry] of candidates) {
    const included = new Set([entry])
    // Walk only eager edges reachable from this entry. A helper that becomes
    // shared or deferred (and its private dependencies) reverts to native CJS.
    for (const parent of included) {
      for (const file of candidatesForEntry) {
        const uses = callers.get(file)
        if (uses.length === 1 && uses[0].file === parent && uses[0].unconditional) {
          included.add(file)
        }
      }
    }
    included.delete(entry)
    if (included.size) bundles.set(entry, included)
  }
  return bundles
}

async function writeBundle (entry, members, output) {
  const dir = path.dirname(entry)
  const bundle = await rollup({
    input: entry,
    treeshake: false,
    plugins: [{
      name: 'native-dynamic-imports',
      resolveDynamicImport: () => false
    }, commonjs({
      strictRequires: true,
      defaultIsModuleExports: true,
      ignoreGlobal: true,
      ignoreDynamicRequires: true,
      ignore (id) {
        if (!id.startsWith('.')) return true
        const file = path.resolve(dir, id)
        return !members.has(file) && !members.has(file + '.js')
      }
    })]
  })
  try {
    await bundle.write({ file: output, format: 'cjs', exports: 'auto', sourcemap: true, strict: false })
  } finally {
    await bundle.close()
  }
}

async function buildApp (source = appSource, outDir = destination) {
  const files = listFiles(source)
  const bundles = planBundles(source, files)
  const bundledHelpers = new Set([...bundles.values()].flatMap(members => [...members]))
  fs.mkdirSync(outDir, { recursive: true })
  // Build beside the destination so relative source-map paths remain valid.
  const stage = fs.mkdtempSync(path.join(path.dirname(outDir), '.app-build-'))
  try {
    for (const file of files) {
      if (bundledHelpers.has(file)) continue
      const output = path.join(stage, path.relative(source, file))
      fs.mkdirSync(path.dirname(output), { recursive: true })
      if (bundles.has(file)) await writeBundle(file, bundles.get(file), output)
      else fs.copyFileSync(file, output)
    }
    // Replace the app's source directories as units so deleted helpers, widgets
    // and old maps cannot survive a rebuild. The renderer and node_modules are
    // staged separately by the existing packaging steps.
    for (const name of fs.readdirSync(stage)) {
      const output = path.join(outDir, name)
      fs.rmSync(output, { recursive: true, force: true })
      fs.renameSync(path.join(stage, name), output)
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
  const before = files.filter(f => f.endsWith('.js')).length
  console.log(`App JavaScript: ${before} files -> ${before - bundledHelpers.size} files (${bundles.size} unminified bundles)`)
}

if (require.main === module) {
  buildApp().then(() => require('./inject-polyfills').main()).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}

module.exports = { buildApp }
