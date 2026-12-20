const path = require('path')
const { assertArm32, nativeFiles } = require('./prepare-linux-arm')
const prepareTar = require('./prepare-linux-tar')

module.exports = async context => {
  const src = require('../../../work/app/lib/install-src.js')
  const unpacked = path.join(context.appOutDir, 'resources', 'app.asar.unpacked')
  for (const file of nativeFiles) assertArm32(path.join(unpacked, file))
  assertArm32(path.join(context.appOutDir, 'electerm'))
  if (src.endsWith('.tar.gz')) await prepareTar(context)
}
