const { prepareArm64, prepareArmv7l, prepareArmAppImage, assertArmv7Rpm } = require('./prepare-linux-arm')
const {
  run,
  writeSrc,
  uploadToR2,
  builder: pb,
  renameDist,
  replaceJSON,
  setChannel
} = require('./build-common')

async function main (arch) {
  if (!['arm64', 'armv7l'].includes(arch)) throw new Error('Expected arm64 or armv7l')
  const armv7 = arch === 'armv7l'
  if (armv7) prepareArmv7l()
  else prepareArm64()

  // Each package publishes its own update channel and install source.
  for (const format of ['tar.gz', 'deb', 'rpm', 'AppImage']) {
    const name = !armv7 && format === 'rpm' ? 'aarch64' : arch
    const src = `linux-${name}.${format}`
    renameDist()
    writeSrc(src)
    if (armv7 && format === 'AppImage') prepareArmAppImage()
    replaceJSON(data => { data.linux.target = [format] })
    setChannel(src)
    let hook = ''
    if (armv7) hook = '--config.afterPack=./src/build/bin/prepare-linux-armv7l.js'
    else if (format === 'tar.gz') hook = '--config.afterPack=./src/build/bin/prepare-linux-tar.js'
    await run(`${pb} --linux --${arch} ${hook}`)
    if (armv7 && format === 'rpm') assertArmv7Rpm(src)
    await uploadToR2(src)
  }
}

main(process.argv[2])
