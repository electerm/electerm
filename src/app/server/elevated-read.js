const { randomUUID } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { Writable } = require('node:stream')
const fs = require('node:fs')
const { dirname, join } = require('node:path')

const previewLimit = 16 * 1024 * 1024

function permissionDenied (err) {
  return err?.code === 3 || err?.code === 'EACCES' || err?.code === 'EPERM'
}

function supportsSudoFile (client, path, encoding = 'utf8') {
  return !!client?.exec && typeof path === 'string' && path.startsWith('/') &&
    !path.includes('\0') && /^utf-?8$/i.test(encoding)
}

function quote (value) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

// Use a non-interactive channel. Keep credentials off the command line and
// separate the password challenge (stderr) from the file bytes (stdout).
async function readAsAdmin (client, path, password, sink, transfer) {
  if (!supportsSudoFile(client, path) || typeof password !== 'string' || /[\r\n\0]/.test(password)) {
    throw new Error('Invalid sudo request')
  }
  const script = '[ -f "$1" ] && [ ! -L "$1" ] || exit 2; ' +
    (transfer ? 'exec cat "$1"' : 'exec head -c ' + (previewLimit + 1) + ' "$1"')
  return runSudo(client, script, [path], password, sink, transfer)
}

async function runSudo (client, body, args, password, sink, transfer) {
  if (typeof password !== 'string' || /[\r\n\0]/.test(password)) throw new Error('Invalid sudo password')
  const script = 'set -eu; PATH=/usr/bin:/bin; export PATH; ' + body
  const token = randomUUID()
  const auth = password ? '-S -p ' + token : '-n'
  const command = 'sudo ' + auth + ' -- /bin/sh -c ' + quote(script) + ' electerm ' + args.map(quote).join(' ')
  const failure = new Error('sudo operation failed. Check the password, sudo policy and target path.')
  let flushed
  let channel
  let timer
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(failure), 30000)
      client.exec(command, (err, stream) => {
        if (!timer || transfer?.onDestroy) {
          stream?.close()
          return reject(failure)
        }
        if (err) return reject(err)
        channel = stream
        let diagnostic = ''
        stream.on('error', reject)
        stream.stderr.on('data', chunk => {
          diagnostic = (diagnostic + chunk).slice(-4096)
          if (!diagnostic.includes(token)) return
          diagnostic = ''
          if (!password) return reject(failure)
          stream.write(password + '\n')
          password = ''
        })
        stream.once('close', code => code === 0 ? resolve() : reject(failure))
        stream.once('data', () => {
          clearTimeout(timer)
          password = ''
        })
        if (transfer) {
          transfer.activeTransfer = {
            pause: () => stream.pause(),
            resume: () => stream.resume(),
            destroy: () => reject(failure)
          }
          let total = 0
          stream.on('data', data => {
            total += data.length
            transfer.onData(total)
          })
        }
        // Success requires both a zero remote exit code and a flushed local sink.
        flushed = pipeline(stream, sink)
        flushed.catch(reject)
        if (transfer?.pausing) stream.pause()
      })
    })
    await flushed
  } finally {
    clearTimeout(timer)
    timer = null
    password = ''
    if (flushed && !sink.writableFinished) sink.destroy()
    channel?.close()
    if (flushed) await flushed.catch(() => {})
  }
}

async function readPreview (session, path, password) {
  const chunks = []
  let bytes = 0
  const makeSink = () => new Writable({
    write (chunk, encoding, done) {
      bytes += chunk.length
      if (bytes > previewLimit) return done(new Error('File exceeds 16 MiB. Download it instead.'))
      chunks.push(chunk)
      done()
    }
  })
  try {
    await session.withFileHandle(() => pipeline(session.sftp.createReadStream(path), makeSink()))
  } catch (error) {
    if (bytes || !permissionDenied(error) || !supportsSudoFile(session.client, path, session.initOptions?.encode)) throw error
    if (password === undefined) return { denied: true }
    if (session.closed) throw new Error('SFTP session closed')
    await readAsAdmin(session.client, path, password, makeSink())
  }
  return { text: Buffer.concat(chunks, bytes).toString('utf8'), bytes }
}

async function elevatedDownload (transfer, password) {
  const { conn, srcPath, dstPath } = transfer
  const temp = join(dirname(dstPath), '.electerm-' + randomUUID())
  const file = await fs.promises.open(temp, 'wx', 0o600)
  try {
    const sink = file.createWriteStream()
    try {
      await readAsAdmin(conn, srcPath, password, sink, transfer)
    } finally {
      sink.destroy()
      await file.close()
    }
    if (transfer.onDestroy) return
    await fs.promises.rename(temp, dstPath)
    transfer.onEnd({ transferred: sink.bytesWritten })
  } finally {
    await fs.promises.rm(temp, { force: true })
  }
}

module.exports = { runSudo, readPreview, elevatedDownload, permissionDenied, supportsSudoFile }
