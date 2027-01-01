const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

// Run one store group with a per-test window and explicit host dependencies.
// The renderer and its native bridge are never initialized.
async function loadStoreModule (name, window, stubs = {}, globals = {}) {
  const entry = name.endsWith('.tsx') ? name : `${name}.ts`
  const input = require.resolve(`../../client/store/${entry}`)
  const { output } = await build({
    input,
    external: id => id !== input,
    write: false,
    output: { format: 'cjs', exports: 'named' }
  })
  const module = { exports: {} }
  runInNewContext(output[0].code, {
    ...globals,
    module,
    exports: module.exports,
    window,
    require: id => stubs[id] || {}
  })
  return module.exports
}

module.exports = async (...args) => (await loadStoreModule(...args)).default
module.exports.loadStoreModule = loadStoreModule
