import initWs from '../../client/common/ws.ts'

const socket = await initWs('sftp', 'files', 'terminal', false, 22, { pid: 'pid', attachToken: 'token' })
// @ts-expect-error A worker can close the socket before acknowledging creation.
socket.close()
if (socket) {
  socket.addEventListener('message', event => event.data.trim())
  const dispose = socket.once<number>(reply => {
    if (reply.error) {
      reply.error.message.trim()
      // @ts-expect-error Failed replies carry no data.
      reply.data.toFixed()
    } else {
      reply.data.toFixed()
    }
  }, 'request', error => error.message.trim())
  // @ts-expect-error Only a connected desktop peer returns a disposer.
  dispose()
  if (typeof dispose === 'function') dispose()
}

const common = await initWs('common', 's', undefined, true)
common?.once(reply => {
  // @ts-expect-error Untyped replies must be narrowed before use.
  reply.data.trim()
}, 'request')
// @ts-expect-error Terminal traffic uses the session socket.
initWs('terminals', 'id')
