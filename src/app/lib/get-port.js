/**
 * get first free open port
 */

const log = require('../common/log')
const globalState = require('./glob-state')
const { getFreePort } = require('./free-port')
let port = null

async function getPort (fromPort = 30975) {
  const serverPort = globalState.get('serverPort')
  if (serverPort) {
    port = parseInt(serverPort, 10)
    return port
  }
  // Concurrent test apps would all probe the same port before any backend
  // child has time to bind it. Each worker starts in its own probe range.
  const testPort = process.env.NODE_TEST && Number(process.env.E2E_SERVER_PORT)
  port = await getFreePort({ from: testPort || fromPort })
  return port
}

module.exports = () => {
  if (port) {
    return port
  }
  return getPort()
    .catch(e => {
      log.error('failed to get free port', e.message)
      throw e
    })
}
