const fs = require('fs')
const { utils } = require('@electerm/ssh2')
const log = require('../../common/log')
const { agentKeys, certificateIdentities, fingerprint, publicPart, SingleKeyAgent } = require('./agent')
const { expandKeyPath, readIdentityPublicKey } = require('./options')

function withCertificate (key, certificate) {
  return [...certificateIdentities(certificate, [key]), key]
}

function lockedSigner (data, file, askPassphrase) {
  let unlocked
  return {
    sign (publicKey, blob, options, callback) {
      unlocked ??= askPassphrase(file).then(passphrase => utils.parseKey(data, passphrase))
      unlocked.then(key => {
        if (!key?.isPrivateKey?.() || !key.getPublicSSH().equals(publicKey.getPublicSSH())) {
          throw new Error('Could not unlock the selected SSH key')
        }
        const signature = key.sign(blob, options.hash)
        if (signature instanceof Error) throw signature
        return signature
      }).then(signature => callback(null, signature), callback)
    }
  }
}

// ssh2's auth handler accepts parsed signing keys and agent objects. Resolve
// each file only when the server allows publickey and the preceding candidate
// has finished. This preserves any factors already accepted by this server.
async function * signingIdentities (options, askPassphrase) {
  const { username, agent, remainingAgent, certificate } = options
  const deferred = []
  const files = options.signingFiles || []
  for (const file of options.inlineSigningKey ? [null, ...files] : files) {
    const name = file || options.keyName || 'privateKey'
    let data = options.inlineSigningKey
    let inlinePublic
    if (file) {
      if (file === 'none' || file.endsWith('.pub') || agent?.alreadyOfferedFile?.(file)) continue
      try {
        data = fs.readFileSync(expandKeyPath(file))
      } catch (err) {
        if (err.code !== 'ENOENT') log.warn('could not read configured SSH key', file, err.message)
        continue
      }
    } else {
      inlinePublic = publicPart(data, options.passphrase)
      if (inlinePublic && agent?.available?.has(fingerprint(inlinePublic))) continue
    }
    const key = utils.parseKey(data, options.passphrase)
    if (key instanceof Error && /passphrase|decrypt/i.test(key.message)) {
      let publicKey = inlinePublic
      if (file) {
        try { publicKey = readIdentityPublicKey(file, options.passphrase) } catch (err) { log.warn('could not read SSH public key', file, err.message) }
      }
      if (publicKey) {
        // Sign only after the server accepts a probe for this public key.
        const signer = lockedSigner(data, name, askPassphrase)
        for (const offered of withCertificate(publicKey, certificate)) {
          yield { type: 'agent', username, agent: new SingleKeyAgent(signer, offered) }
        }
      } else {
        deferred.push({ file: name, data })
      }
    } else if (key?.isPrivateKey?.()) {
      for (const offered of withCertificate(key, certificate)) yield { type: 'publickey', username, key: offered }
    }
  }
  // Older encrypted formats lack a public half. Try them after other
  // configured files, before offering the rest of an unrestricted agent.
  for (const { file, data } of deferred) {
    const passphrase = await askPassphrase(file)
    if (!passphrase) continue
    const key = utils.parseKey(data, passphrase)
    if (!key?.isPrivateKey?.()) continue
    for (const offered of withCertificate(key, certificate)) yield { type: 'publickey', username, key: offered }
  }
  if (remainingAgent) yield * availableAgentKeys(remainingAgent, username)
}

// Start discovery on the existing transport only if ssh2 requests this signer.
async function * discoveredSigningIdentities (discover, askPassphrase) {
  for await (const { options, keyName } of discover()) {
    if (options.signingFiles || options.privateKey) {
      yield * signingIdentities({ ...options, inlineSigningKey: options.privateKey, keyName, remainingAgent: undefined }, askPassphrase)
    }
  }
}

async function * availableAgentKeys (agent, username) {
  try {
    yield * agentKeys(agent, username)
  } catch (err) {
    log.warn('could not list SSH agent identities', err.message)
  }
}

module.exports = { availableAgentKeys, signingIdentities, discoveredSigningIdentities }
