const { echo, rm } = require('shelljs')
const {
  run,
  writeSrc,
  uploadToR2,
  linuxLauncherBuilder,
  replaceJSON,
  renameDist,
  setChannel
} = require('./build-common')

async function main () {
  echo('running build for linux part 1')

  // deb and AppImage each publish a channel-named update yml.
  // Give every target its own channel so they don't overwrite the same release asset.
  echo('build tar.gz')
  rm('-rf', 'dist')
  let src = 'linux-x64.tar.gz'
  writeSrc(src)
  setChannel(src)
  await run(`${linuxLauncherBuilder} tar.gz`)
  await uploadToR2(src)
  renameDist()

  echo('build deb')
  rm('-rf', 'dist')
  src = 'linux-amd64.deb'
  writeSrc(src)
  setChannel(src)
  await run(`${linuxLauncherBuilder} deb`)
  await uploadToR2(src)
  renameDist()

  echo('build linux-x86_64.AppImage')
  rm('-rf', 'dist')
  src = 'linux-x86_64.AppImage'
  writeSrc(src)
  replaceJSON(
    (data) => {
      data.linux.target = ['AppImage']
    }
  )
  setChannel(src)
  await run(linuxLauncherBuilder)
  await uploadToR2(src)
  renameDist()
}

main()
