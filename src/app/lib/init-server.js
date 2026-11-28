/**
 * server init script
 */

const createChildServer = require('../server/child-process')
const { createDesktopSessionHost } = require('./desktop-session-host')
const { createDesktopCommonHost } = require('./desktop-common-host')
const globalState = require('./glob-state')

module.exports = async (config, env, sysLocale) => {
  return new Promise((resolve, reject) => {
    const child = createChildServer(config, env, sysLocale, (backend, workerEnv) => {
      const openCommon = createDesktopCommonHost(backend)
      globalState.set('openCommonChannel', openCommon)
      const host = createDesktopSessionHost(backend, workerEnv, require('electron'))
      globalState.set('desktopSessions', host)
      backend.once('disconnect', () => {
        if (globalState.get('openCommonChannel') === openCommon) globalState.set('openCommonChannel', null)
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
