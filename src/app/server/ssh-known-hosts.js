const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const { dirname, join } = require('path')
const { parseKey } = require('@electerm/ssh2/lib/protocol/keyParser.js')

function foldHostCase (name) {
  // Fold only ASCII. Unicode lowercasing can merge distinct DNS names, and
  // an IPv6 zone after '%' can be a case-sensitive interface name.
  const zone = name.indexOf('%')
  const end = zone === -1 ? name.length : zone
  return name.slice(0, end).replace(/[A-Z]/g, letter => letter.toLowerCase()) + name.slice(end)
}

function unbracketHost (host) {
  if (typeof host !== 'string') {
    return ''
  }
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function normalizeHost (host) {
  return foldHostCase(unbracketHost(host))
}

function getKnownHostsPath () {
  return join(os.homedir(), '.ssh', 'known_hosts')
}

function getKnownHostCandidates (host, port) {
  const original = unbracketHost(host)
  const normalizedPort = Number(port) || 22
  const candidates = []
  // OpenSSH hashes lowercase names. Also try hashes made from the exact input.
  for (const name of new Set([foldHostCase(original), original])) {
    if (normalizedPort === 22 && name) candidates.push(name)
    candidates.push(`[${name}]:${normalizedPort}`)
  }
  return candidates
}

function hasWildcard (token) {
  return token.includes('*') || token.includes('?')
}

function matchesWildcard (pattern, folded, candidate) {
  // A wildcard can consume '%', so use the candidate's position to decide
  // when to switch back to the original, case-sensitive pattern.
  const zone = candidate.indexOf('%')
  let pos = 0
  let index = 0
  let star = -1
  let retry = 0
  while (pos < candidate.length) {
    const literal = zone !== -1 && pos > zone ? pattern[index] : folded[index]
    if (literal === '*') {
      star = index++
      retry = pos
    } else if (literal === '?' || literal === candidate[pos]) {
      index++
      pos++
    } else if (star !== -1) {
      // Let the most recent '*' consume one more character.
      index = star + 1
      pos = ++retry
    } else {
      return false
    }
  }
  while (pattern[index] === '*') index++
  return index === pattern.length
}

function matchesHashedHost (entry, candidate) {
  const parts = entry.split('|')
  if (parts.length !== 4 || parts[1] !== '1') {
    return false
  }
  try {
    const salt = Buffer.from(parts[2], 'base64')
    const hash = Buffer.from(parts[3], 'base64')
    const digest = crypto
      .createHmac('sha1', salt)
      .update(candidate)
      .digest()
    return digest.equals(hash)
  } catch {
    return false
  }
}

function matchesHostToken (token, candidates) {
  if (!token) {
    return false
  }
  if (token.startsWith('|1|')) {
    return candidates.some(candidate => matchesHashedHost(token, candidate))
  }
  const name = foldHostCase(token)
  if (!hasWildcard(token)) return candidates.includes(name)
  return candidates.some(candidate => matchesWildcard(token, name, candidate))
}

function matchesKnownHostField (hostField, host, port) {
  return matchesHostCandidates(hostField, getKnownHostCandidates(host, port))
}

function matchesHostCandidates (hostField, candidates) {
  const tokens = hostField.split(',').map(token => token.trim()).filter(Boolean)
  let matched = false
  for (const token of tokens) {
    const isNegative = token.startsWith('!')
    const cleanToken = isNegative ? token.slice(1) : token
    if (!matchesHostToken(cleanToken, candidates)) {
      continue
    }
    if (isNegative) {
      return false
    }
    matched = true
  }
  return matched
}

function parseKnownHostsLine (line) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) {
    return null
  }
  const parts = trimmed.split(/\s+/)
  if (parts.length < 3) {
    return null
  }
  let marker
  if (parts[0].startsWith('@')) {
    if (parts.length < 4) {
      return null
    }
    marker = parts.shift()
    if (marker !== '@cert-authority' && marker !== '@revoked') {
      return null
    }
  }
  const [hosts, keyType, keyData] = parts
  if (!hosts || !keyType || !keyData) {
    return null
  }
  return {
    marker,
    hosts,
    keyType,
    keyData
  }
}

function getHostKeyMeta (hostKey) {
  const parsed = parseKey(hostKey)
  if (parsed instanceof Error) {
    throw parsed
  }
  return {
    keyType: parsed.type,
    keyData: parsed.getPublicSSH().toString('base64'),
    sha256: crypto.createHash('sha256').update(hostKey).digest('base64')
  }
}

function formatSha256Fingerprint (sha256) {
  return `SHA256:${sha256}`
}

async function readKnownHostsFile (knownHostsPath = getKnownHostsPath()) {
  try {
    return await fs.promises.readFile(knownHostsPath, 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return ''
    }
    throw err
  }
}

async function checkKnownHosts (options) {
  const {
    host,
    port,
    hostKey,
    knownHostsPath = getKnownHostsPath()
  } = options
  const knownHosts = await readKnownHostsFile(knownHostsPath)
  const meta = getHostKeyMeta(hostKey)
  const allEntries = knownHosts.split(/\r?\n/).map(parseKnownHostsLine).filter(Boolean)
  const candidates = getKnownHostCandidates(host, port)
  const matchingEntries = allEntries.filter(entry => matchesHostCandidates(entry.hosts, candidates))
  const isSameType = entry => entry.marker !== '@cert-authority' &&
    entry.keyType === meta.keyType
  const isSameKey = entry => entry.keyData === meta.keyData
  const isRevoked = entry => entry.marker === '@revoked'
  // Include the requested port so a negated pattern can veto the fallback.
  const fallbackCandidates = [...candidates, ...getKnownHostCandidates(host, 22)]
  const matchesFallback = entry => isSameType(entry) && isSameKey(entry) &&
    matchesHostCandidates(entry.hosts, fallbackCandidates)

  // Revocation takes precedence over trust, regardless of line order.
  if (matchingEntries.some(entry => isRevoked(entry) && isSameType(entry) && isSameKey(entry)) ||
      allEntries.some(entry => isRevoked(entry) && matchesFallback(entry))) {
    return { status: 'revoked', meta, knownHostsPath }
  }
  // Only rely on port 22 if this port has no entry of the same type.
  const sameTypeEntries = matchingEntries.filter(isSameType)
  const exactMatch = sameTypeEntries.length
    ? sameTypeEntries.some(isSameKey)
    : allEntries.some(matchesFallback)
  if (exactMatch) {
    return {
      status: 'match',
      meta,
      knownHostsPath
    }
  }
  if (sameTypeEntries.length) {
    return {
      status: 'mismatch',
      meta,
      knownHostsPath,
      entries: sameTypeEntries
    }
  }
  return {
    status: 'not-found',
    meta,
    knownHostsPath,
    entries: matchingEntries
  }
}

async function appendKnownHost (options) {
  const {
    host,
    port,
    hostKey,
    knownHostsPath = getKnownHostsPath()
  } = options
  const meta = getHostKeyMeta(hostKey)
  await fs.promises.mkdir(dirname(knownHostsPath), {
    recursive: true,
    mode: 0o700
  })
  const hostToken = Number(port) && Number(port) !== 22
    ? `[${normalizeHost(host)}]:${Number(port)}`
    : normalizeHost(host)
  const prefix = await readKnownHostsFile(knownHostsPath)
  const needsNewline = prefix && !prefix.endsWith('\n')
  const line = `${hostToken} ${meta.keyType} ${meta.keyData}\n`
  await fs.promises.appendFile(knownHostsPath, `${needsNewline ? '\n' : ''}${line}`, {
    mode: 0o600
  })
  return meta
}

async function removeKnownHost (options) {
  const {
    host,
    port,
    keyType,
    knownHostsPath = getKnownHostsPath()
  } = options
  const content = await readKnownHostsFile(knownHostsPath)
  if (!content) {
    return
  }
  const candidates = getKnownHostCandidates(host, port)
  const filtered = content.split(/\r?\n/).flatMap(line => {
    const entry = parseKnownHostsLine(line)
    if (!entry || entry.marker || entry.keyType !== keyType ||
        !matchesHostCandidates(entry.hosts, candidates)) {
      return line
    }
    // Remove exact aliases individually. A matching wildcard still protects
    // other hosts, so exclude just the endpoint being updated.
    let exclude = false
    const remaining = entry.hosts.split(',').filter(token => {
      if (token.startsWith('!') || !matchesHostToken(token, candidates)) return true
      if (!hasWildcard(token)) return false
      exclude = true
      return true
    })
    if (exclude) remaining.unshift('!' + candidates[0])
    if (!remaining.some(token => !token.startsWith('!'))) {
      return []
    }
    return line.replace(entry.hosts, () => remaining.join(','))
  })
  await fs.promises.writeFile(knownHostsPath, filtered.join('\n'), {
    mode: 0o600
  })
}

async function replaceKnownHost (options) {
  const {
    host,
    port,
    hostKey,
    knownHostsPath = getKnownHostsPath()
  } = options
  const meta = getHostKeyMeta(hostKey)
  await removeKnownHost({
    host,
    port,
    keyType: meta.keyType,
    knownHostsPath
  })
  return appendKnownHost({
    host,
    port,
    hostKey,
    knownHostsPath
  })
}

function buildUnknownHostPrompt (options) {
  const {
    host,
    port,
    meta,
    knownHostsPath = getKnownHostsPath()
  } = options
  const target = Number(port) && Number(port) !== 22
    ? `[${normalizeHost(host)}]:${Number(port)}`
    : normalizeHost(host)
  return {
    mode: 'confirm',
    name: `Trust SSH host key for ${target}?`,
    instructions: [
      `The authenticity of host '${target}' can't be established.`,
      `Key type: ${meta.keyType}`,
      `Fingerprint: ${formatSha256Fingerprint(meta.sha256)}`,
      `Known hosts file: ${knownHostsPath}`,
      'Trust this host key and add it to known_hosts?'
    ],
    prompts: [],
    submitText: 'Trust and Save',
    cancelText: 'Reject',
    confirmResult: 'trust'
  }
}

function buildHostMismatchError (options) {
  const {
    host,
    port,
    meta,
    knownHostsPath = getKnownHostsPath()
  } = options
  const target = Number(port) && Number(port) !== 22
    ? `[${normalizeHost(host)}]:${Number(port)}`
    : normalizeHost(host)
  return new Error(
    [
      `SSH host key verification failed for ${target}.`,
      `Presented ${meta.keyType} fingerprint ${formatSha256Fingerprint(meta.sha256)} does not match ${knownHostsPath}.`,
      'Remove the old known_hosts entry if you trust the new host key.'
    ].join(' ')
  )
}

function buildHostMismatchPrompt (options) {
  const {
    host,
    port,
    meta,
    knownHostsPath = getKnownHostsPath()
  } = options
  const target = Number(port) && Number(port) !== 22
    ? `[${normalizeHost(host)}]:${Number(port)}`
    : normalizeHost(host)
  return {
    mode: 'confirm',
    name: `SSH host key changed for ${target}`,
    instructions: [
      'WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!',
      `The host key for '${target}' has changed.`,
      `New key type: ${meta.keyType}`,
      `New fingerprint: ${formatSha256Fingerprint(meta.sha256)}`,
      `Known hosts file: ${knownHostsPath}`,
      'This could indicate a man-in-the-middle attack, or the remote host was reinstalled (e.g. router reboot).',
      'Update the known_hosts entry with the new key?'
    ],
    prompts: [],
    submitText: 'Update Key',
    cancelText: 'Reject',
    confirmResult: 'trust'
  }
}

function createHostVerifier (options) {
  const {
    host,
    port,
    knownHostsPath = getKnownHostsPath(),
    confirm,
    onError
  } = options
  return (hostKey, verify) => {
    checkKnownHosts({
      host,
      port,
      hostKey,
      knownHostsPath
    })
      .then(async (result) => {
        if (result.status === 'match') {
          verify(true)
          return
        }
        if (result.status === 'revoked') {
          onError && onError(buildHostMismatchError({
            host,
            port,
            meta: result.meta,
            knownHostsPath
          }))
          verify(false)
          return
        }
        if (result.status === 'mismatch') {
          const accepted = await confirm(buildHostMismatchPrompt({
            host,
            port,
            meta: result.meta,
            knownHostsPath
          }))
          if (!accepted) {
            onError && onError(buildHostMismatchError({
              host,
              port,
              meta: result.meta,
              knownHostsPath
            }))
            verify(false)
            return
          }
          await replaceKnownHost({
            host,
            port,
            hostKey,
            knownHostsPath
          })
          verify(true)
          return
        }
        const accepted = await confirm(buildUnknownHostPrompt({
          host,
          port,
          meta: result.meta,
          knownHostsPath
        }))
        if (!accepted) {
          onError && onError(new Error('SSH host key verification was canceled by the user.'))
          verify(false)
          return
        }
        await appendKnownHost({
          host,
          port,
          hostKey,
          knownHostsPath
        })
        verify(true)
      })
      .catch((err) => {
        onError && onError(err)
        verify(false)
      })
  }
}

module.exports = {
  appendKnownHost,
  buildHostMismatchError,
  buildHostMismatchPrompt,
  buildUnknownHostPrompt,
  checkKnownHosts,
  createHostVerifier,
  formatSha256Fingerprint,
  getHostKeyMeta,
  getKnownHostCandidates,
  getKnownHostsPath,
  matchesHashedHost,
  matchesKnownHostField,
  normalizeHost,
  parseKnownHostsLine,
  removeKnownHost,
  replaceKnownHost
}
