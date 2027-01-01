const { existsSync } = require('node:fs')
const { extname } = require('node:path')

// Node requires the extension that Vite infers for relative renderer imports.
module.exports = function resolveClientImport (name, context, next) {
  if (!name.startsWith('.') || extname(name)) return next(name, context)
  const js = name + '.js'
  return next(existsSync(new URL(js, context.parentURL)) ? js : name + '.ts', context)
}
