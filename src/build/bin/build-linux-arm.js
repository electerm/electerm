const { echo } = require('shelljs')
const { prepareArmv7l, prepareArmAppImage, assertArmv7Rpm } = require('./prepare-linux-arm')
const {
  run,
  writeSrc,
  uploadToR2,
  builder: pb,
  linuxLauncherBuilder,
  renameDist,
  replaceJSON
} = require('./build-common')

async function main () {
  echo('============================================')
  echo('==== Start: running build for linux part 3 arm64/armv7l ====')
  echo('============================================')

  echo('============================================')
  echo('==== Start: build linux.arm64.tar.gz ====')
  echo('============================================')
  let src = 'linux-arm64.tar.gz'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['tar.gz']
    }
  )
  await run(`${linuxLauncherBuilder} --arm64`).catch(error => {
    echo('❌ Fatal error in build linux.arm64.tar.gz:')
    console.error(error)
  })
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.arm64.deb ====')
  echo('============================================')
  src = 'linux-arm64.deb'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['deb']
    }
  )
  await run(`${linuxLauncherBuilder} --arm64`).catch(error => {
    echo('❌ Fatal error in build linux.arm64.deb:')
    console.error(error)
  })
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.aarch64.rpm ====')
  echo('============================================')
  src = 'linux-aarch64.rpm'
  renameDist()
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['rpm']
    }
  )
  await run(`${linuxLauncherBuilder} --arm64`).catch(error => {
    echo('❌ Fatal error in build linux.aarch64.rpm:')
    console.error(error)
  })
  await uploadToR2(src)

  echo('============================================')
  echo('==== Start: build linux.arm64.AppImage ====')
  echo('============================================')
  src = 'linux-arm64.AppImage'
  renameDist()
  writeSrc(src)
  prepareArmAppImage()
  replaceJSON(
    (data) => {
      data.linux.target = ['AppImage']
    }
  )
  await run(`${linuxLauncherBuilder} --arm64`)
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
  assertArmv7Rpm(src)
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
