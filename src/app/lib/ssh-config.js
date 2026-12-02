const uid = require('../common/uid')
const { expandSshPath, sshPathTokens } = require('./ssh-config-path')
const { readSshConfigSections } = require('./ssh-config-sections')
const { loadSshConfig, sshConfigHostToBookmark } = require('ssh-config-loader')
const defaultIdentities = require('../common/ssh-default-identities').map(name => '~/.ssh/' + name)

module.exports = function loadBookmarks (options = {}) {
  const { hosts, defaults } = loadSshConfig(options)
  const config = readSshConfigSections(options)

  function resolveEndpoint (alias, user, portOverride) {
    const { values, declared } = config.resolve(alias, user, portOverride)
    const port = Number(portOverride) || Number(values.port) || options.defaultPort || 22
    const username = values.user || options.defaultUsername || config.localUser
    const tokens = sshPathTokens(alias, values, port, username, config.localUser)
    const rawFiles = values.identityfile || []
    const files = rawFiles.map(file => expandSshPath(file, tokens)).filter(file => file && file !== 'none')
    const certificate = expandSshPath(values.certificatefile?.[0], tokens)
    const socket = values.identityagent
    // A bare agent variable (e.g. SSH_AUTH_SOCK) follows the live desktop session.
    const agent = socket && !/^\$(?:\w+|\{\w+\})$/.test(socket) ? expandSshPath(socket, tokens) || 'none' : socket
    const restricted = /^(yes|true)$/i.test(values.identitiesonly)
    const source = hosts.find(host => host.host === alias)
    const host = {
      ...source,
      host: alias,
      hostName: tokens.h,
      port,
      user: username,
      identityFileList: [],
      identitiesOnly: 'no',
      identityAgent: agent || '',
      certificateFile: certificate || '',
      proxyJumpList: []
    }
    const bookmark = sshConfigHostToBookmark(host, { hosts, defaults })
    if (certificate && certificate !== 'none' && !bookmark.certificate) bookmark.certificatePath = certificate
    if (restricted || rawFiles.length) {
      if (!restricted) bookmark.identitiesOnly = false
      bookmark.identityFiles = rawFiles.length ? files : defaultIdentities
      const privateFile = files.find(file => !file.endsWith('.pub'))
      if (privateFile) bookmark.privateKeyPath = privateFile
      bookmark.useSshAgent = true
    }
    if (bookmark.sshAgent === 'none') bookmark.useSshAgent = false
    return { bookmark, jumps: values.proxyjump?.replace(/%([%hnpr])/g, (_, token) => tokens[token]), declared }
  }

  function resolveJumps (first, destination) {
    const chain = []
    const seen = new Set([destination])
    let jumps = first
    while (jumps && jumps !== 'none') {
      const route = jumps.split(',').map(target => {
        const match = /^(?:(.+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(target.trim())
        const alias = match ? match[2].replace(/^\[|\]$/g, '') : target.trim()
        const endpoint = resolveEndpoint(alias, match?.[1], match?.[3])
        const hop = endpoint.bookmark
        return {
          jumps: endpoint.jumps,
          hop: {
            ...hop,
            id: uid(),
            useSshAgent: hop.useSshAgent !== false,
            sshAgent: hop.sshAgent || ''
          }
        }
      })
      // An explicit predecessor overrides a hop's own ProxyJump. Only the
      // first endpoint of this list can introduce an earlier part of the route.
      const next = route[0].hop
      const nextId = JSON.stringify([next.title, next.username, next.port])
      if (seen.has(nextId)) return
      seen.add(nextId)
      chain.unshift(...route.map(entry => entry.hop))
      jumps = route[0].jumps
    }
    return chain
  }

  return [...config.aliases].flatMap(alias => {
    const { bookmark, jumps, declared } = resolveEndpoint(alias)
    if (!declared || /[*?]/.test(bookmark.host)) return []
    if (jumps && jumps !== 'none') {
      const id = JSON.stringify([alias, bookmark.username || config.localUser, bookmark.port])
      const chain = resolveJumps(jumps, id)
      if (!chain) {
        console.warn('skipping recursive SSH ProxyJump route', alias)
        return []
      }
      bookmark.hasHopping = true
      bookmark.connectionHoppings = chain
    }
    return bookmark
  })
}
