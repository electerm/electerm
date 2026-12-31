/**
 * server init script
 */

const createChildServer = require('../server/child-process')
const { createDesktopSessionHost } = require('./desktop-session-host')
const { createDesktopCommonHost } = require('./desktop-common-host')
const { createDesktopDocuments } = require('./desktop-documents')
const globalState = require('./glob-state')

module.exports = async (config, env, sysLocale) => {
  const systemCAs = await createChildServer.loadSystemCAs(env)
  if (globalState.get('quitting')) throw new Error('Application is quitting')
  return new Promise((resolve, reject) => {
    const child = createChildServer(config, env, sysLocale, systemCAs, (backend, workerEnv) => {
      const documents = createDesktopDocuments(backend)
      globalState.set('desktopDocuments', documents)
      const common = createDesktopCommonHost(backend, documents)
      globalState.set('desktopCommon', common)
      const { app, utilityProcess, MessageChannelMain } = require('electron')
      const host = createDesktopSessionHost(backend, workerEnv, { app, utilityProcess, MessageChannelMain, documents })
      globalState.set('desktopSessions', host)
      backend.once('disconnect', () => {
        documents.close()
        if (globalState.get('desktopDocuments') === documents) globalState.set('desktopDocuments', null)
        if (globalState.get('desktopCommon') === common) globalState.set('desktopCommon', null)
        if (globalState.get('desktopSessions') === host) globalState.set('desktopSessions', null)
      })
    })
    const port = `${config.host}:${config.port}`
    let settled = false
    // only the first outcome counts: the caller must not wait forever when the
    // backend cannot bind its port (Windows reserved range, blocked by AV, ...)
    const fail = (msg) => {
      if (settled) {
        return
      }
      settled = true
      reject(new Error(msg))
    }
    child.on('exit', (code) => {
      globalState.set('childPid', null)
      fail(`local backend server exited before it was ready (code ${code}), port ${port}`)
    })
    globalState.set('childPid', child.pid)
    child.on('message', (m) => {
      if (!m || settled) {
        return
      }
      if (m.serverInited) {
        settled = true
        resolve(child)
      } else if (m.serverInited === false) {
        fail(`cannot listen on ${port}: ${m.error?.message || 'unknown error'}`)
      }
    })
  })
}
