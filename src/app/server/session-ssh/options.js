const fs = require('fs')
const os = require('os')
const { spawnSync } = require('child_process')
const path = require('path')
const { utils } = require('@electerm/ssh2')
const { pick } = require('../../lib/lodash')
const log = require('../../common/log')
const defaultIdentities = require('../../common/ssh-default-identities')
const { bookmarkAlgorithms } = require('../ssh2-alg')
const { IdentityAgent, fingerprint, identityFingerprint } = require('./agent')

const endpointFields = [
  'host', 'port', 'username', 'password', 'privateKey', 'privateKeyPath',
  'passphrase', 'certificate', 'certificatePath', 'authType', 'agentIdentity', 'identityFiles', 'identitiesOnly'
]

function isIdentityPublicKey (name) {
  // OpenSSH stores an identity's certificate beside its .pub file.
  return name.endsWith('.pub') && !name.endsWith('-cert.pub')
}

function expandKeyPath (file) {
  return /^~(?:$|[/\\])/.test(file) ? path.resolve(os.homedir(), file.slice(2)) : file
}

function resolveKeyFiles (options, fields = ['privateKey', 'certificate']) {
  for (const key of fields) {
    const rawPath = options[key + 'Path']
    const file = typeof rawPath === 'string' ? rawPath.trim() : ''
    if (!file || options[key]) continue
    const expanded = expandKeyPath(file)
    try {
      options[key] = fs.readFileSync(expanded, 'utf8')
    } catch (err) {
      // Imported password bookmarks can still point at a key from another machine.
      if (!options.password) throw new Error(`cannot read ${key} file ${file}: ${err.message}`)
      log.warn(`skip unreadable ${key} file, a password is saved`, file, err.message)
    }
  }
  return options
}

function readIdentityPublicKey (file) {
  const expanded = expandKeyPath(file)
  const publicFile = expanded.endsWith('.pub') ? expanded : expanded + '.pub'
  try {
    const key = utils.parseKey(fs.readFileSync(publicFile))
    if (key instanceof Error || key.isPrivateKey?.() !== false) throw new Error('Expected a public key in ' + publicFile)
    return key
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  // Modern OpenSSH private files keep the public half in the clear. Export
  // that half even when the companion .pub file has been removed.
  if (fs.existsSync(expanded)) {
    const result = spawnSync('ssh-keygen', ['-e', '-P', '', '-f', expanded], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000
    })
    if (result.status === 0) {
      // ssh2 accepts modern curves in wire format; its RFC4716 text reader
      // handles only the older algorithms.
      const body = result.stdout.match(/(?:^|\n)((?:[A-Za-z0-9+/=]+\r?\n)+)---- END SSH2 PUBLIC KEY ----/)
      const key = body && utils.parseKey(Buffer.from(body[1], 'base64'))
      if (key?.isPrivateKey?.() === false) return key
    }
  }
}

function agentSocket (setting) {
  if (!setting || setting === 'SSH_AUTH_SOCK') return process.env.SSH_AUTH_SOCK
  if (setting === 'none') return undefined
  const variable = /^\$(?:\{(\w+)\}|(\w+))$/.exec(setting)
  if (variable) return process.env[variable[1] || variable[2]]
  return expandKeyPath(setting)
}

function getAgentOptions ({ useSshAgent, sshAgent, agentForward, authType, agentIdentity, identityFiles, identitiesOnly, certificate, privateKey, privateKeyPath }) {
  const only = authType === 'agent'
  let agent = (only || useSshAgent !== false) && agentSocket(sshAgent)
  if (!agent && only) throw new Error('SSH agent socket is unavailable')
  let remainingAgent
  const files = identityFiles || (privateKeyPath && !privateKey ? [privateKeyPath] : undefined)
  if (agent && (only ? agentIdentity : files || certificate)) {
    const identities = new Set()
    const fileIdentities = new Map()
    if (only && agentIdentity) {
      identities.add(identityFingerprint(agentIdentity.trim()))
    } else {
      for (const file of files || []) {
        try {
          const key = readIdentityPublicKey(file)
          if (key) {
            const id = fingerprint(key)
            identities.add(id)
            fileIdentities.set(file, id)
          }
        } catch (err) {
          log.warn('could not identify configured SSH key', file, err.message)
        }
      }
    }
    const restricted = only || (!!identityFiles && identitiesOnly !== false)
    const hasFileCandidate = !privateKey && files && [privateKeyPath, ...files].some(file => file && file !== 'none' && !file.endsWith('.pub'))
    if (!restricted && hasFileCandidate) remainingAgent = new IdentityAgent(agent, identities, 'remaining')
    agent = new IdentityAgent(agent, identities, restricted || remainingAgent ? 'preferred' : 'all', certificate, fileIdentities)
  }
  const options = { agent: agent || undefined }
  if (remainingAgent) options.remainingAgent = remainingAgent
  if (agent && agentForward === true) options.agentForward = true
  return options
}

function getShareOptions (initOptions) {
  return {
    ...pick(initOptions, ['readyTimeout', 'keepaliveCountMax', 'keepaliveInterval']),
    tryKeyboard: true,
    algorithms: bookmarkAlgorithms(initOptions)
  }
}

function buildConnectOptions (initOptions) {
  const options = {
    ...getShareOptions(initOptions),
    ...pick(initOptions, [...endpointFields, 'encode'])
  }
  if (options.identitiesOnly === true && !options.identityFiles) {
    options.identityFiles = options.privateKeyPath ? [options.privateKeyPath] : options.privateKey ? [] : defaultIdentities.map(name => '~/.ssh/' + name)
  }
  if (options.authType === 'agent') {
    delete options.identityFiles
    for (const key of ['privateKey', 'privateKeyPath', 'password', 'passphrase', 'certificate', 'certificatePath']) delete options[key]
    options.tryKeyboard = false
  }
  if (!options.passphrase) delete options.passphrase
  if ('debug' in initOptions) log.setDebugMode(!!initOptions.debug)
  if (initOptions.debug) options.debug = log.log
  // Every discovered signing key needs the endpoint's certificate. Private
  // key paths can wait until after the agent has had its own attempt.
  resolveKeyFiles(options, ['certificate'])
  const agentSettings = pick(initOptions, ['useSshAgent', 'sshAgent', 'agentForward'])
  return Object.assign(options, getAgentOptions({ ...agentSettings, ...options }))
}

module.exports = { buildConnectOptions, endpointFields, expandKeyPath, isIdentityPublicKey, readIdentityPublicKey, resolveKeyFiles }
