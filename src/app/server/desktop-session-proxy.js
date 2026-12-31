const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')

// Session control (resize, SSH prompts, etc.) travels through the backend.
// Session data goes directly between the renderer and the utility process.
function createDesktopSessionProxy (parent) {
  const sessions = new Map()

  function exited (child, code) {
    if (!child.connected) return
    child.connected = false
    sessions.delete(child.attachToken)
    child.emit('exit', code)
  }

  parent.on('message', msg => {
    if (msg?.type !== 'desktop-session') return
    const child = sessions.get(msg.token)
    if (!child) return
    if (msg.action === 'exit') exited(child, msg.code)
    if (msg.action === 'transfer') child.sessionOwners.set(msg.pid, msg.documentId)
    if (msg.action === 'message') {
      const { data } = msg
      if (data?.type === 'ssh-shell-added') child.sessionOwners.set(data.pid, data.documentId)
      if (data?.type === 'ssh-shell-closed') child.sessionOwners.delete(data.pid)
      child.emit('message', data)
    }
  })
  parent.once('disconnect', () => {
    for (const child of sessions.values()) exited(child, 1)
  })

  return (pid, sessionType, documentId) => {
    if (!parent.connected) throw new Error('Desktop session supervisor disconnected')
    const child = new EventEmitter()
    const token = randomUUID()
    child.attachToken = token
    // One SSH worker can serve shells in different desktop documents.
    child.sessionOwners = new Map([[pid, documentId]])
    child.connected = true
    sessions.set(token, child)
    function send (action, payload) {
      if (!child.connected || !parent.connected) throw new Error('Session process disconnected')
      try {
        parent.send({ type: 'desktop-session', token, action, ...payload }, err => {
          if (err) exited(child, 1)
        })
      } catch (err) {
        exited(child, 1)
        throw err
      }
    }
    child.send = data => send('message', { data })
    child.kill = () => {
      if (!child.connected || !parent.connected) return
      try {
        send('kill')
      } catch {
        // The main process disconnected before the kill could be delivered.
      }
    }
    send('spawn', { pid, sessionType, documentId })
    return child
  }
}

module.exports = { createDesktopSessionProxy }
