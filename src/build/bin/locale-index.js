// The locale package only lists filenames. Extract display names and match
// rules here so the desktop process can choose a language before loading it.
const { writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

const index = Object.entries(require('@electerm/electerm-locales'))
  .map(([id, { name, match }]) => ({ id, name, match }))

if (require.main === module) {
  const rows = index.map(item => JSON.stringify(item))
  writeFileSync(resolve(__dirname, '../../app/lib/locale-index.json'), '[\n  ' + rows.join(',\n  ') + '\n]\n')
}

module.exports = index
