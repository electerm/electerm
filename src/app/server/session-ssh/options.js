const fs = require('fs')
const os = require('os')
const path = require('path')
const { utils } = require('@electerm/ssh2')
const { pick } = require('../../lib/lodash')
const log = require('../../common/log')
const defaultIdentities = require('../../common/ssh-default-identities')
const { bookmarkAlgorithms } = require('../ssh2-alg')
const { IdentityAgent, fingerprint, identityFingerprint, publicPart } = require('./agent')

const endpointFields = [
  'host', 'port', 'username', 'password', 'privateKey', 'privateKeyPath',
  'passphrase', 'certificate', 'certificatePath', 'agentIdentity', 'identityFiles', 'identitiesOnly',
  'discoverSshKeysWithPassword'
]

function isIdentityPublicKey (name) {
  // OpenSSH stores an identity's certificate beside its .pub file.
  return name.endsWith('.pub') && !name.endsWith('-cert.pub')
}

function expandKeyPath (file) {
  return /^~(?:$|[/\\])/.test(file) ? path.resolve(os.homedir(), file.slice(2)) : file
}

function resolveKeyFile (options, key) {
  const rawPath = options[key + 'Path']
  const file = typeof rawPath === 'string' ? rawPath.trim() : ''
  if (!file || options[key]) return options
  try {
    options[key] = fs.readFileSync(expandKeyPath(file), 'utf8')
  } catch (err) {
    const otherSigner = key === 'certificate' && (options.privateKey || options.privateKeyPath ||
      options.agentIdentity || options.identityFiles?.some(file => file && file !== 'none'))
    if (!options.password && !otherSigner) throw new Error(`cannot read ${key} file ${file}: ${err.message}`)
    log.warn(`skip unreadable ${key} file`, file, err.message)
  }
  return options
}

function readIdentityPublicKey (file, passphrase) {
  const expanded = expandKeyPath(file)
  const explicitPublic = expanded.endsWith('.pub')
  if (!explicitPublic) {
    // A rotated private file and an old companion can name different keys.
    // Prefer the selected file's own public half, even when it is encrypted.
    try {
      return publicPart(fs.readFileSync(expanded), passphrase)
    } catch { /* A public-only copy can still select a key held by the agent. */ }
  }
  const publicFile = explicitPublic ? expanded : expanded + '.pub'
  try {
    const key = utils.parseKey(fs.readFileSync(publicFile))
    if (key?.isPrivateKey?.() !== false) throw new Error('Expected a public key in ' + publicFile)
    return key
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
}

function agentSocket (setting) {
  if (!setting || setting === 'SSH_AUTH_SOCK') return process.env.SSH_AUTH_SOCK
  if (setting === 'none') return undefined
  const variable = /^\$(?:\{(\w+)\}|(\w+))$/.exec(setting)
  if (variable) return process.env[variable[1] || variable[2]]
  return expandKeyPath(setting)
}

// A standalone path supplements an explicit IdentityFile list. When it
// already occurs in that list, retain the declared order.
function orderedKeyFiles (privateKeyPath, files) {
  if (privateKeyPath && !files?.includes(privateKeyPath)) return [privateKeyPath, ...(files || [])]
  return files
}

function getAgentOptions ({ useSshAgent, sshAgent, agentForward, password, agentIdentity, identityFiles, identitiesOnly, certificate, privateKey, privateKeyPath, passphrase }) {
  let agent = useSshAgent !== false && agentSocket(sshAgent)
  let remainingAgent
  const files = orderedKeyFiles(privateKey ? undefined : privateKeyPath, identityFiles)
  if (agent && (agentIdentity || files || privateKey || certificate)) {
    const hasFileCandidate = files?.some(file =>
      typeof file === 'string' && file && file !== 'none' && !file.endsWith('.pub')
    )
    const identities = new Set()
    const fileIdentities = new Map()
    if (agentIdentity) {
      try {
        identities.add(identityFingerprint(agentIdentity))
      } catch (err) {
        if (!password && !privateKey && !hasFileCandidate) throw err
        log.warn('skip invalid SSH agent identity', err.message)
      }
    } else {
      const inline = privateKey && publicPart(privateKey, passphrase)
      if (inline) identities.add(fingerprint(inline))
    }
    for (const file of files || []) {
      try {
        const key = readIdentityPublicKey(file, passphrase)
        if (key) {
          const id = fingerprint(key)
          if (!agentIdentity) identities.add(id)
          fileIdentities.set(file, id)
        }
      } catch (err) {
        log.warn('could not identify configured SSH key', file, err.message)
      }
    }
    const restricted = agentIdentity || ((files || privateKey) && identitiesOnly !== false)
    if (!restricted && (hasFileCandidate || privateKey || password)) remainingAgent = new IdentityAgent(agent, identities, 'remaining', certificate)
    agent = new IdentityAgent(agent, identities, restricted || remainingAgent ? 'preferred' : 'all', certificate, fileIdentities, !!agentIdentity)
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
  // Legacy file fields accept surrounding whitespace. An OpenSSH list can
  // contain quoted filenames with literal leading or trailing spaces.
  if (typeof options.agentIdentity === 'string') options.agentIdentity = options.agentIdentity.trim()
  if (typeof options.privateKeyPath === 'string' && !options.identityFiles?.includes(options.privateKeyPath)) {
    options.privateKeyPath = options.privateKeyPath.trim()
  }
  if (options.identitiesOnly === true && !options.identityFiles) {
    options.identityFiles = options.privateKeyPath ? [options.privateKeyPath] : options.privateKey ? [] : defaultIdentities.map(name => '~/.ssh/' + name)
  }
  if (!options.passphrase) delete options.passphrase
  if ('debug' in initOptions) log.setDebugMode(!!initOptions.debug)
  if (initOptions.debug) options.debug = log.log
  // Every discovered signing key needs the endpoint's certificate. Private
  // key paths can wait until after the agent has had its own attempt.
  resolveKeyFile(options, 'certificate')
  const agentSettings = pick(initOptions, ['useSshAgent', 'sshAgent', 'agentForward'])
  return Object.assign(options, getAgentOptions({ ...agentSettings, ...options }))
}

module.exports = { buildConnectOptions, endpointFields, expandKeyPath, isIdentityPublicKey, orderedKeyFiles, readIdentityPublicKey, resolveKeyFile }
