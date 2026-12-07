const { createSessionChannels } = require('./session-channels')

class SftpHandshakeError extends Error {}

// ssh2 exposes the SFTP object to its public callback only after negotiation.
// Check the first packet before its parser can discard an apparent oversized
// length and start interpreting the rest of a login message as binary data.
function checkVersionPacket (channel, fail) {
  const header = Buffer.alloc(5)
  let received = 0
  const push = channel.push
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

async function openFileSubsystem (conn, timeout, signal) {
  let owned, timer, abort
  try {
    return await new Promise((resolve, reject) => {
      owned = createSessionChannels(conn, channel => checkVersionPacket(channel, reject))
      abort = () => reject(new Error('SFTP session closed'))
      signal.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => reject(new SftpHandshakeError('SFTP handshake timed out')), timeout)
      owned.client.sftp((err, sftp) => {
        if (signal.aborted && !err) sftp.end()
        if (err) reject(err)
        else resolve(sftp)
      })
    })
  } catch (err) {
    owned?.close()
    throw err
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

module.exports = { openFileSubsystem, SftpHandshakeError }
