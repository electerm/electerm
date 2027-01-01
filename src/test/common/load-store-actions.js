const { runInNewContext } = require('node:vm')
const { build } = require('rolldown')

// Run one store group with a per-test window and explicit host dependencies.
// The renderer and its native bridge are never initialized.
module.exports = async function loadStoreActions (name, window, stubs = {}, globals = {}) {
  const input = require.resolve(`../../client/store/${name}.ts`)
  const { output } = await build({
    input,
    external: id => id !== input,
    write: false,
    output: { format: 'cjs' }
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
