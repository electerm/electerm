const { createSessionChannels } = require('./session-channels')

class SftpHandshakeError extends Error {}

// ssh2 exposes the SFTP object to its public callback only after negotiation.
// Check the first packet before its parser can discard an apparent oversized
// length and start interpreting the rest of a login message as binary data.
function checkVersionPacket (channel, fail) {
  const header = Buffer.alloc(5)
  let received = 0
  const push = channel.push
  // ssh2 removes its temporary error listener after negotiation. A later
  // protocol error still belongs to this channel; ssh2 closes it and settles
  // outstanding requests after emitting the event.
  channel.on('error', fail)
  channel.push = function (data) {
    if (!data) return push.call(this, data)
    const copied = data.copy(header, received, 0, header.length - received)
    received += copied
    if (received < 4) return
    const length = header.readUInt32BE()
    if (length < 5 || length > channel._maxInPktLen || (received === 5 && header[4] !== 2)) {
      const prefix = header.subarray(0, 4)
      const display = prefix.every(byte => byte >= 32 && byte <= 126)
        ? JSON.stringify(prefix.toString('ascii'))
        : '0x' + prefix.toString('hex')
      fail(new SftpHandshakeError('Invalid SFTP handshake (response starts with ' + display +
        '). Check the SFTP subsystem and non-interactive shell output.'))
      // Only EOF should reach the parser while this channel is closing.
      channel.push = data => { if (data === null) return push.call(channel, null) }
      return
    }
    if (received < header.length) return
    delete channel.push
    if (copied === header.length) return push.call(this, data)
    push.call(this, header)
    if (copied < data.length) return push.call(this, data.subarray(copied))
  }
}

async function withFileChannels (conn, timeout, signal, start, onChannel) {
  let owned, timer, abort
  try {
    return await new Promise((resolve, reject) => {
      owned = createSessionChannels(conn, channel => onChannel?.(channel, reject))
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
      if (signal.aborted && !err) sftp.end()
      if (err) reject(err)
      else resolve(sftp)
    })
  }, checkVersionPacket)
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
