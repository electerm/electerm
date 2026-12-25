import { sanitizeTerminalCwd } from './ssh-reload-state.js'

let nextRequestId = 0

// Read the actual local process cwd without typing `pwd` or depending on shell
// integration. Use the control sender so this query is never broadcast to
// other sessions. A failed/old server must not block directory restoration.
export function readStartupLocalCwd (socket, {
  send = data => socket.send(data),
  directory = '',
  timeoutMs = 1000
} = {}) {
  if (!socket || socket.readyState !== 1) return Promise.resolve('')
  return new Promise(resolve => {
    const requestId = 'startup-cwd-' + ++nextRequestId
    const finish = (cwd = '') => {
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      socket.removeEventListener('close', onClose)
      socket.removeEventListener('error', onClose)
      resolve(cwd)
    }
    const onClose = () => finish()
    const onMessage = event => {
      if (typeof event.data !== 'string') return
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (message?.action !== 'local-cwd-response' || message.requestId !== requestId) return
      const cwd = sanitizeTerminalCwd(message.cwd)
      finish(cwd.startsWith('/') ? cwd : '')
    }
    const timer = setTimeout(finish, timeoutMs)
    socket.addEventListener('message', onMessage)
    socket.addEventListener('close', onClose)
    socket.addEventListener('error', onClose)
    try {
      send(JSON.stringify({ action: 'get-local-cwd', requestId, directory }))
    } catch {
      finish()
    }
  })
}
