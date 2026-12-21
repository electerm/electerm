const path = require('path')
const { assertArm32, nativeFiles } = require('./prepare-linux-arm')
const prepareLauncher = require('./prepare-linux-launcher')

module.exports = async context => {
  const unpacked = path.join(context.appOutDir, 'resources', 'app.asar.unpacked')
  for (const file of nativeFiles) assertArm32(path.join(unpacked, file))
  assertArm32(path.join(context.appOutDir, 'electerm'))
  await prepareLauncher(context)
}
