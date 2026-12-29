const fs = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')
const { finished } = require('node:stream/promises')
const asar = require('@electron/asar')

const entry = 'assets/index.html'

async function disableUpgradeCheck (archive) {
  const html = asar.extractFile(archive, entry).toString('utf8')
  const bootstrap = /(<script>\s*window\.et = \{(?:(?!<\/script>)[^\r\n])*\})(\s*<\/script>)/g
  if ([...html.matchAll(bootstrap)].length !== 1) {
    throw new Error('Expected one window.et bootstrap script in ' + entry)
  }
  const patched = Buffer.from(html.replace(bootstrap, '$1\nwindow.et.disableUpgradeCheck = true$2'))
  const { header, headerSize } = asar.getRawHeader(archive)
  const streams = []

  function addEntries (files, dir = '') {
    for (const [name, info] of Object.entries(files)) {
      const file = path.posix.join(dir, name)
      const unpacked = Boolean(info.unpacked)
      const shared = { path: file, unpacked }
      const outside = path.join(archive + '.unpacked', file)
      if (info.files) {
        streams.push({ ...shared, type: 'directory' })
        addEntries(info.files, file)
      } else if (info.link !== undefined) {
        const symlink = path.posix.relative(path.posix.dirname(file), info.link.replaceAll(path.sep, '/'))
        streams.push({ ...shared, type: 'link', symlink, stat: { mode: 0o777 } })
      } else {
        const replace = file === entry
        if (replace && unpacked) throw new Error('Expected a packed ' + entry)
        const size = replace ? patched.length : info.size
        const mode = unpacked ? fs.statSync(outside).mode : info.executable ? 0o755 : 0o644
        const start = 8 + headerSize + Number(info.offset)
        const streamGenerator = () => {
          if (replace) return Readable.from([patched])
          if (unpacked) return fs.createReadStream(outside)
          return size ? fs.createReadStream(archive, { start, end: start + size - 1 }) : Readable.from([])
        }
        streams.push({ ...shared, type: 'file', stat: { size, mode }, streamGenerator })
      }
    }
  }

  addEntries(header.files)
  // Preserve the original unpacked files and modes, including native modules.
  // ASAR needs to regenerate the header and integrity for the changed HTML.
  const scratch = fs.mkdtempSync(path.join(path.dirname(archive), 'copr-asar-'))
  try {
    const dest = path.join(scratch, 'app.asar')
    await finished(await asar.createPackageFromStreams(dest, streams))
    fs.renameSync(dest, archive)
    asar.uncache(archive)
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

if (require.main === module) {
  disableUpgradeCheck(process.argv[2]).catch(err => {
    console.error(err)
    process.exitCode = 1
  })
}

module.exports = disableUpgradeCheck
