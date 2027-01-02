const { readFileSync, writeFileSync } = require('fs')
const { resolve, sep } = require('path')

function createLocalEnv (root) {
  const sample = readFileSync(resolve(__dirname, '../init/.sample.env'), 'utf8')
  // Forward slashes keep dotenv from interpreting Windows paths as escapes.
  const dataPath = resolve(root, 'data').replaceAll(sep, '/')
  const content = sample.replace(/^DATA_PATH=.*$/m, () => `DATA_PATH="${dataPath}"`)
  try {
    writeFileSync(resolve(root, '.env'), content, { flag: 'wx' })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
}

module.exports = { createLocalEnv }
