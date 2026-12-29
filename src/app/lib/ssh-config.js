const fs = require('fs')
const os = require('os')
const path = require('path')
const uid = require('../common/uid')
const { expandSshPath, sshPathTokens } = require('./ssh-config-path')
const { readSshConfigSections, UnresolvedSshConfig } = require('./ssh-config-sections')
const { sshConfigHostToBookmark } = require('ssh-config-loader')
const defaultIdentities = require('../common/ssh-default-identities').map(name => '~/.ssh/' + name)

// These options already have a dedicated representation in the converter.
// Other resolved directives are retained in the bookmark's description.
const knownOptions = new Set((
  'hostname port user identityfile certificatefile proxycommand proxyjump forwardagent addkeystoagent ' +
  'identitiesonly identityagent userknownhostsfile stricthostkeychecking serveraliveinterval serveralivecountmax ' +
  'compression connectionattempts connecttimeout tcpkeepalive controlmaster controlpath controlpersist ' +
  'localforward remoteforward dynamicforward'
).split(' '))

function forwardAddress (spec) {
  const match = /^(?:(\[[^\]]+\]|[^:]*):)?(\d+)$/.exec(spec)
  if (match) return { address: match[1]?.replace(/^\[|\]$/g, ''), port: Number(match[2]) }
}

// OpenSSH time format: seconds, or parts with a unit such as 1m or 1h30m
function parseKeepaliveSeconds (time = '') {
  if (!/^\d+(?:[smhdw]\d+)*[smhdw]?$/i.test(time)) return
  const units = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }
  const seconds = [...time.toLowerCase().matchAll(/(\d+)([smhdw]?)/g)]
    .reduce((sum, [, count, unit]) => sum + count * units[unit || 's'], 0)
  // Node.js resets delays above the signed 32-bit millisecond limit to 1 ms.
  if (seconds * 1000 <= 0x7fffffff) return seconds
}

function parseForwards (specs = [], dynamic = false) {
  return specs.flatMap(spec => {
    const [source, destination] = spec.split(/\s+/)
    const local = forwardAddress(source)
    if (!local) return []
    const forward = { bindAddress: local.address, port: local.port }
    if (dynamic) return forward
    const remote = destination && forwardAddress(destination)
    return remote?.address ? { ...forward, host: remote.address, hostPort: remote.port } : []
  })
}

module.exports = async function loadBookmarks (options = {}) {
  const config = readSshConfigSections(options)

  async function resolveEndpoint (alias, user, portOverride, sessionType = 'shell') {
    const { values, declared } = await config.resolve(alias, user, portOverride, sessionType)
    const port = Number(portOverride) || Number(values.port) || options.defaultPort || 22
    const username = values.user || options.defaultUsername || config.localUser
    const tokens = sshPathTokens(alias, values, port, username, config.localUser)
    const rawFiles = values.identityfile || []
    const files = rawFiles.map(file => expandSshPath(file, tokens)).filter(file => file && file !== 'none')
    const restricted = /^(yes|true)$/i.test(values.identitiesonly)
    // A RemoteForward with no target is a SOCKS proxy that listens on the
    // server. ssh does not open it under ClearAllForwardings.
    const reverseProxies = /^(yes|true)$/i.test(values.clearallforwardings)
      ? []
      : values.remoteforward?.filter(spec => !spec.includes(' '))
    const bookmark = sshConfigHostToBookmark({
      host: alias,
      // The loader expands HostName tokens. Every % in our resolved host is literal.
      hostName: tokens.h.replaceAll('%', '%%'),
      port,
      user: username,
      proxyCommand: values.proxycommand,
      controlMaster: values.controlmaster,
      serverAliveInterval: parseKeepaliveSeconds(values.serveraliveinterval),
      serverAliveCountMax: values.serveralivecountmax === undefined ? undefined : Number(values.serveralivecountmax),
      localForward: parseForwards(values.localforward),
      remoteForward: parseForwards(values.remoteforward),
      dynamicForward: parseForwards(values.dynamicforward, true),
      // Port 0 (chosen by the server) is not supported. The loader drops the
      // proxy when PermitRemoteOpen limits where it may connect.
      remoteDynamicForward: parseForwards(reverseProxies, true).filter(forward => forward.port),
      permitRemoteOpen: values.permitremoteopen,
      extraOptions: Object.fromEntries(Object.entries(values).filter(([name]) => !knownOptions.has(name)))
    })
    // Imported certificates are snapshots. A missing optional certificate
    // must leave the configured identities available for ordinary signing.
    const certificates = []
    for (const raw of values.certificatefile || []) {
      const file = expandSshPath(raw, tokens)
      if (!file || file === 'none') continue
      try {
        const expanded = /^~(?:$|[/\\])/.test(file) ? path.resolve(os.homedir(), file.slice(2)) : file
        const certificate = (await fs.promises.readFile(expanded, 'utf8')).trim()
        if (certificate) certificates.push(certificate)
      } catch (err) {
        console.warn('could not import SSH certificate', file, err.message)
      }
    }
    if (certificates.length) bookmark.certificate = certificates.join('\n')
    // Every OpenSSH endpoint uses signing keys on the client, including
    // downstream hops with no explicit IdentityFile and no agent.
    if (!restricted) bookmark.identitiesOnly = false
    bookmark.identityFiles = rawFiles.length ? files : [...defaultIdentities]
    const privateFile = files.find(file => !file.endsWith('.pub'))
    if (privateFile) bookmark.privateKeyPath = privateFile
    // Resolve the authentication socket once with this hop's tokens. Agent
    // forwarding stays opt-in on the bookmark, as it was before loader 2.0.
    const socket = values.identityagent
    if (socket) {
      // Bare variables follow the live desktop session.
      bookmark.sshAgent = /^\$(?:\w+|\{\w+\})$/.test(socket) ? socket : expandSshPath(socket, tokens) || 'none'
    }
    bookmark.useSshAgent = bookmark.sshAgent !== 'none'
    return {
      bookmark,
      jumps: values.proxyjump?.replace(/%([%hnpr])/g, (_, token) => tokens[token]),
      proxyCommand: values.proxycommand && values.proxycommand.toLowerCase() !== 'none',
      declared
    }
  }

  async function resolveJumps (first, destination) {
    const chain = []
    const seen = new Set([destination])
    let jumps = first
    while (jumps && jumps !== 'none') {
      const route = []
      for (const target of jumps.split(',')) {
        const address = target.trim()
        const uri = /^ssh:\/\//i.test(address)
        const authority = uri ? address.slice(6).replace(/\/$/, '') : address
        const match = /^(?:(.+)@)?(\[[^\]]+\]|[^:/]+)(?::(\d+))?$/.exec(authority)
        if (!match) throw new UnresolvedSshConfig('invalid ProxyJump ' + target)
        const alias = match[2].replace(/^\[|\]$/g, '')
        let user = match[1]
        if (uri && user) {
          try { user = decodeURIComponent(user) } catch { throw new UnresolvedSshConfig('invalid ProxyJump username') }
        }
        const endpoint = await resolveEndpoint(alias, user, match[3], 'none')
        const hop = endpoint.bookmark
        route.push({
          jumps: endpoint.jumps,
          proxyCommand: endpoint.proxyCommand,
          hop: {
            ...hop,
            id: uid(),
            useSshAgent: hop.useSshAgent !== false,
            sshAgent: hop.sshAgent || ''
          }
        })
      }
      // An explicit predecessor overrides a hop's own ProxyJump. Only the
      // first endpoint of this list can introduce an earlier part of the route.
      const next = route[0].hop
      if (route[0].proxyCommand) throw new UnresolvedSshConfig('requires an external ProxyCommand for ' + next.title)
      const nextId = JSON.stringify([next.title, next.username, next.port])
      if (seen.has(nextId)) return
      seen.add(nextId)
      chain.unshift(...route.map(entry => entry.hop))
      jumps = route[0].jumps
    }
    return chain
  }

  async function importAlias (alias) {
    const { bookmark, jumps, proxyCommand, declared } = await resolveEndpoint(alias)
    // The bookmark importer does not translate OpenSSH shell commands.
    // A host that requires one must never silently become a direct connection.
    if (proxyCommand) throw new UnresolvedSshConfig('requires an external ProxyCommand for ' + alias)
    if (!declared || /[*?]/.test(bookmark.host)) return
    if (jumps && jumps !== 'none') {
      const id = JSON.stringify([alias, bookmark.username || config.localUser, bookmark.port])
      const chain = await resolveJumps(jumps, id)
      if (!chain) {
        console.warn('skipping recursive SSH ProxyJump route', alias)
        return
      }
      bookmark.hasHopping = true
      bookmark.connectionHoppings = chain
    }
    return bookmark
  }
  const bookmarks = []
  for (const alias of config.aliases) {
    try {
      const bookmark = await importAlias(alias)
      if (bookmark) bookmarks.push(bookmark)
    } catch (err) {
      if (!(err instanceof UnresolvedSshConfig)) throw err
      console.warn('skipping SSH bookmark', alias, err.message)
    }
  }
  return bookmarks
}
