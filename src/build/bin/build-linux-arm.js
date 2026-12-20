const { echo } = require('shelljs')
const { prepareArmv7l, prepareArmAppImage } = require('./prepare-linux-arm')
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
  echo('==== Start: running build for linux part 3 arm64/armv7l ====')
  echo('============================================')

  echo('============================================')
  echo('==== Start: build linux.arm64.AppImage ====')
  echo('============================================')
  let src = 'linux-arm64.AppImage'
  renameDist()
  writeSrc(src)
  prepareArmAppImage()
  replaceJSON(
    (data) => {
      data.linux.target = ['AppImage']
    }
  )
  await run(`${pb} --linux --arm64`)
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.armv7l.tar.gz ====')
  echo('============================================')
  src = 'linux-armv7l.tar.gz'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['tar.gz']
    }
  )
  prepareArmv7l()
  await run(`${pb} --config.afterPack=./src/build/bin/prepare-linux-armv7l.js --linux --armv7l`)
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.armv7l.deb ====')
  echo('============================================')
  src = 'linux-armv7l.deb'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['deb']
    }
  )
  await run(`${pb} --config.afterPack=./src/build/bin/prepare-linux-armv7l.js --linux --armv7l`)
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.armv7l.rpm ====')
  echo('============================================')
  src = 'linux-armv7l.rpm'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['rpm']
    }
  )
  await run(`${pb} --config.afterPack=./src/build/bin/prepare-linux-armv7l.js --linux --armv7l`)
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.armv7l.AppImage ====')
  echo('============================================')
  src = 'linux-armv7l.AppImage'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['AppImage']
    }
  )
  await run(`${pb} --config.afterPack=./src/build/bin/prepare-linux-armv7l.js --linux --armv7l`)
  await uploadToR2(src)

  echo('✅ All Linux ARM builds completed successfully')
}

main()
