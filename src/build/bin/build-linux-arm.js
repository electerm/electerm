const { echo } = require('shelljs')
const { prepareArmv7l, assertArmv7Rpm } = require('./prepare-linux-arm')
const {
  run,
  writeSrc,
  uploadToR2,
  builder: pb,
  renameDist,
  replaceJSON
} = require('./build-common')

async function main () {
  echo('============================================')
  echo('==== Start: build linux.armv7l.rpm ====')
  echo('============================================')
  const src = 'linux-armv7l.rpm'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['rpm']
    }
  )
  prepareArmv7l()
  await run(`${pb} --config.afterPack=./src/build/bin/prepare-linux-armv7l.js --linux --armv7l`)
  assertArmv7Rpm(src)
  await uploadToR2(src)
}

main()
