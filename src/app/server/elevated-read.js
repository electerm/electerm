const { randomUUID } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { Writable } = require('node:stream')
const fs = require('node:fs')
const { dirname, join } = require('node:path')

const { SudoReadCache } = require('./sudo-read-cache')

function readCache (session) {
  if (session.closed) throw new Error('SFTP session closed')
  if (!session.sudoReads) {
    session.sudoReads = new SudoReadCache(session.client)
  }
  return session.sudoReads
}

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
  const denied = Object.assign(new Error(failure.message), { sudoDenied: true })
  let challenged = false
  let received = false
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
          if (!password) return reject(denied)
          challenged = true
          stream.write(password + '\n')
          password = ''
        })
        stream.once('close', code => code === 0 ? resolve() : reject(code === 1 && !received ? denied : failure))
        stream.once('data', () => {
          received = true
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
    return challenged
  } finally {
    clearTimeout(timer)
    timer = null
    password = ''
    if (flushed && !sink.writableFinished) sink.destroy()
    channel?.close()
    if (flushed) await flushed.catch(() => {})
  }
}

async function readPreview (session, path, password, reuse) {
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
    return readCache(session).read('preview', path, password, reuse, async credential => {
      const challenged = await readAsAdmin(session.client, path, credential, makeSink())
      return { challenged, result: { text: Buffer.concat(chunks, bytes).toString('utf8'), bytes } }
    })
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

module.exports = { readCache, runSudo, readPreview, elevatedDownload, permissionDenied, supportsSudoFile }
