// ssh2's shell callback only exposes the channel after the server accepts the
// PTY and shell requests. Keep the earlier CHANNEL_OPEN confirmation as well,
// so timing out either request can close just this channel. This per-call
// receiver uses the channel manager from our pinned @electerm/ssh2 client.
// Concurrent opens keep using their own callbacks on the real manager.
function openSharedShellChannel (conn, window, options, timeout) {
  let channel
  let expired = false
  let timer
  const client = Object.create(conn)
  client._chanMgr = {
    add (onOpen) {
      function opened (err, stream) {
        if (expired) return stream?.close()
        channel = stream
        onOpen(err, stream)
      }
      opened.type = onOpen.type
      return conn._chanMgr.add(opened)
    }
  }
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      expired = true
      channel?.close()
      reject(new Error('SSH shell request timed out'))
    }, timeout)
    client.shell(window, options, (err, stream) => {
      if (err) reject(err)
      else resolve(stream)
    })
  }).finally(() => clearTimeout(timer))
}

module.exports = { openSharedShellChannel }
