const uid = require('../common/uid')
const { readSshConfigSections } = require('./ssh-config-sections')
const { loadSshConfig, sshConfigHostToBookmark } = require('ssh-config-loader')
const defaultIdentities = require('../common/ssh-default-identities').map(name => '~/.ssh/' + name)

module.exports = function loadBookmarks (options = {}) {
  const { hosts, defaults } = loadSshConfig(options)
  const config = readSshConfigSections(options)

  function resolveEndpoint (alias, user) {
    const { values, declared } = config.resolve(alias, user)
    const files = values.identityfile || []
    const restricted = /^(yes|true)$/i.test(values.identitiesonly)
    const source = hosts.find(host => host.host === alias)
    const host = {
      ...source,
      host: alias,
      hostName: values.hostname || alias,
      port: Number(values.port) || options.defaultPort || 22,
      user: values.user || options.defaultUsername || '',
      identityFileList: restricted ? [] : files.filter(file => file !== 'none'),
      identitiesOnly: 'no',
      identityAgent: values.identityagent || '',
      certificateFile: values.certificatefile?.[0] || '',
      proxyJumpList: []
    }
    const bookmark = sshConfigHostToBookmark(host, { hosts, defaults })
    if (restricted) {
      bookmark.identityFiles = files.length ? files.filter(file => file !== 'none') : defaultIdentities
      const privateFile = bookmark.identityFiles.find(file => !file.endsWith('.pub'))
      if (privateFile && files.length) bookmark.privateKeyPath = privateFile
      bookmark.useSshAgent = true
    }
    if (bookmark.sshAgent === 'none') bookmark.useSshAgent = false
    return { bookmark, jumps: values.proxyjump, declared }
  }

  function resolveJumps (first, destination) {
    const chain = []
    const seen = new Set([destination])
    let jumps = first
    while (jumps && jumps !== 'none') {
      const route = jumps.split(',').map(target => {
        const match = /^(?:(.+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(target.trim())
        const alias = match ? match[2].replace(/^\[|\]$/g, '') : target.trim()
        const endpoint = resolveEndpoint(alias, match?.[1])
        const hop = endpoint.bookmark
        return {
          jumps: endpoint.jumps,
          hop: {
            ...hop,
            id: uid(),
            username: hop.username || config.localUser,
            port: Number(match?.[3]) || hop.port,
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
