const { createSessionChannels } = require('./session-channels')

class SftpHandshakeError extends Error {}

async function withFileChannels (conn, timeout, signal, start) {
  let owned, timer, abort
  try {
    return await new Promise((resolve, reject) => {
      owned = createSessionChannels(conn)
      abort = () => reject(new Error('SFTP session closed'))
      if (signal.aborted) return abort()
      signal.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => reject(new SftpHandshakeError('SFTP handshake timed out')), timeout)
      start(owned.client, resolve, reject)
    })
  } catch (err) {
    owned?.close()
    throw err
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

function openFileSubsystem (conn, timeout, signal) {
  return withFileChannels(conn, timeout, signal, (client, resolve, reject) => {
    client.sftp((err, sftp) => {
      if (err?.level === 'sftp-protocol') {
        return reject(new SftpHandshakeError(
          `Invalid SFTP handshake (${err.message}). Check the SFTP subsystem and non-interactive shell output.`,
          { cause: err }
        ))
      }
      if (err) return reject(err)
      if (signal.aborted) sftp.end()
      resolve(sftp)
    })
  })
}

// A broken external subsystem may print a banner while SSH exec is healthy.
// Only use the command-based filesystem when stdout contains just our reply.
function checkFileExec (conn, timeout, signal) {
  const marker = 'electerm-sftp-check'
  return withFileChannels(conn, timeout, signal, (client, resolve, reject) => {
    client.exec('echo ' + marker, (err, stream) => {
      if (err) return reject(err)
      let output = ''
      const invalid = () => reject(new Error('Unexpected SSH command output'))
      stream.on('error', reject)
      stream.stderr.on('data', invalid)
      stream.on('data', chunk => {
        if (output.length + chunk.length > marker.length + 2) return invalid()
        output += chunk.toString('latin1')
      })
      stream.once('close', (code, signal) => {
        if (signal || (code != null && code !== 0) || (output !== marker + '\n' && output !== marker + '\r\n')) return invalid()
        resolve()
      })
    })
  })
}

module.exports = { openFileSubsystem, checkFileExec, SftpHandshakeError }
