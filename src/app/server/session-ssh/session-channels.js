// ssh2's public callbacks run after PTY, exec or subsystem negotiation. Track
// CHANNEL_OPEN confirmations on a per-tab receiver so closing the tab also
// releases channels whose negotiation has not finished.
function createSessionChannels (conn, onChannel) {
  const pending = new Set()
  const channels = new Set()
  let closed = false
  const client = Object.create(conn)
  client._chanMgr = {
    add (onOpen) {
      if (closed) throw new Error('SSH tab closed')
      function opened (err, channel) {
        if (!onOpen) return channel?.destroy()
        pending.delete(opened)
        const complete = onOpen
        onOpen = null
        if (channel) {
          channels.add(channel)
          channel.once('close', () => channels.delete(channel))
          onChannel?.(channel)
        }
        complete(err, channel)
      }
      opened.type = onOpen.type // ssh2 distinguishes SFTP from ordinary channels here.
      const id = conn._chanMgr.add(opened)
      if (id !== -1) pending.add(opened)
      return id
    }
  }
  return {
    client,
    close () {
      if (closed) return
      closed = true
      for (const onOpen of pending) onOpen(new Error('SSH tab closed'))
      pending.clear()
      for (const channel of channels) channel.destroy()
      channels.clear()
    }
  }
}

module.exports = { createSessionChannels }
