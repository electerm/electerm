/**
 * run server in child process
 *
 */

const { fork } = require('child_process')
const { resolve } = require('path')
const { existsSync, writeFileSync, unlinkSync } = require('fs')
const { tmpdir } = require('os')
const { join } = require('path')
const log = require('../common/log')
const getSystemCAs = require('../lib/system-ca')

// NODE_USE_SYSTEM_CA was introduced in Node 24.6 and backported to 22.19.
function needsExport ({ platform, nodeVersion }) {
  const [major, minor] = nodeVersion.split('.').map(Number)
  const supportsNativeCA = major > 24 || (major === 24 && minor >= 6) ||
    (major === 22 && minor >= 19)
  return platform !== 'win32' || !supportsNativeCA
}

function utf8Locale (sysLocale, env) {
  // Electron on Linux reports the C/POSIX locale using its ICU name.
  if (sysLocale === 'en-US@posix') return 'C.UTF-8'
  const [locale, modifier] = sysLocale.split('@')
  const candidate = locale.replace('-', '_') + '.UTF-8' + (modifier ? '@' + modifier : '')
  if (process.platform === 'darwin' && !env.LC_ALL && !env.LC_MESSAGES && !env.LANGUAGE) {
    // Apple's language/region combinations can have no corresponding libc locale.
    const roots = [env.PATH_LOCALE, '/usr/share/locale', '/usr/local/share/locale']
    if (candidate.includes('/') || !roots.some(root => root && existsSync(join(root, candidate, 'LC_CTYPE')))) {
      return 'en_US.UTF-8'
    }
  }
  return candidate
}

function serverEnv (config, env, sysLocale, extraCaFile) {
  // Clean Electron-specific env vars from child process environment
  const cleanEnv = Object.assign({}, env)
  delete cleanEnv.ELECTRON_RUN_AS_NODE

  return {
    ...cleanEnv,
    LANG: env.LANG ?? utf8Locale(sysLocale, env),
    electermPort: config.port,
    electermHost: config.host,
    // Main checks the password and grants each document on its private pipe.
    // This applies to native WebSockets as well as supervised session ports.
    desktopDocumentAuth: '1',
    tokenElecterm: config.tokenElecterm,
    ELECTERM_DEBUG: config.debug ? '1' : '',
    ELECTERM_SHELL_USE_SYSTEM_CA: env.NODE_USE_SYSTEM_CA,
    NODE_USE_SYSTEM_CA: '1',
    NODE_EXTRA_CA_CERTS: env.NODE_EXTRA_CA_CERTS || extraCaFile
  }
}

function loadSystemCAs (env) {
  return !env.NODE_EXTRA_CA_CERTS &&
    needsExport({ platform: process.platform, nodeVersion: process.versions.node }) &&
    getSystemCAs()
}

module.exports = (config, env, sysLocale, systemCAs, superviseSessions) => {
  let extraCaFile
  if (systemCAs) {
    extraCaFile = join(tmpdir(), `electerm-system-ca-${Date.now()}.pem`)
    writeFileSync(extraCaFile, systemCAs)
  }

  const childEnv = serverEnv(config, env, sysLocale, extraCaFile)
  childEnv.ELECTERM_DESKTOP_SESSION_PORT = superviseSessions ? '1' : '0'
  const child = fork(resolve(__dirname, './server.js'), {
    env: childEnv,
    cwd: process.cwd()
  }, (error, stdout, stderr) => {
    if (error || stderr) {
      throw error || stderr
    }
    log.info(stdout)
  })

  if (superviseSessions) superviseSessions(child, childEnv)

  if (extraCaFile) {
    child.on('exit', () => {
      try { unlinkSync(extraCaFile) } catch {}
    })
  }

  return child
}

module.exports.loadSystemCAs = loadSystemCAs
module.exports.needsExport = needsExport
module.exports.serverEnv = serverEnv
