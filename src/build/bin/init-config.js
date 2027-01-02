const { copyFileSync } = require('node:fs')
const { resolve } = require('node:path')

function initConfig (root) {
  for (const name of ['eslint.promises.json', 'tsconfig.client.json']) {
    copyFileSync(resolve(__dirname, '../init', name), resolve(root, name))
  }
}

if (require.main === module) initConfig(resolve(__dirname, '../../..'))

module.exports = { initConfig }
