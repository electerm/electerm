const { EventEmitter } = require('events')

// Node forks deliver the message directly. Electron utility processes deliver
// a MessageEvent which can also carry a port for the terminal renderer.
function sessionWorkerParent (worker) {
  if (!worker.parentPort) return worker
  const parent = new EventEmitter()
  const port = worker.parentPort
  port.on('message', event => parent.emit('message', event.data, event.ports))
  parent.send = message => port.postMessage(message)
  return parent
}

module.exports = { sessionWorkerParent }
