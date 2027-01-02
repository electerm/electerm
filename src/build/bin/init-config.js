const { constants, copyFileSync, readdirSync } = require('node:fs')
const { resolve } = require('node:path')

function initConfig (root, source = resolve(__dirname, '../init')) {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    // createLocalEnv turns the sample into .env with a project-specific DATA_PATH.
    if (!entry.isFile() || entry.name === '.sample.env') continue
    try {
      copyFileSync(resolve(source, entry.name), resolve(root, entry.name), constants.COPYFILE_EXCL)
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
  }
}

if (require.main === module) initConfig(resolve(__dirname, '../../..'))

module.exports = { initConfig }
