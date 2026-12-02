const fs = require('fs')
const os = require('os')
const path = require('path')
const uid = require('../common/uid')
const { expandSshPath, sshPathTokens } = require('./ssh-config-path')
const { readSshConfigSections, UnresolvedSshConfig } = require('./ssh-config-sections')
const { loadSshConfig, sshConfigHostToBookmark } = require('ssh-config-loader')
const defaultIdentities = require('../common/ssh-default-identities').map(name => '~/.ssh/' + name)

module.exports = function loadBookmarks (options = {}) {
  const { hosts, defaults } = loadSshConfig(options)
  const config = readSshConfigSections(options)

  function resolveEndpoint (alias, user, portOverride, sessionType = 'shell') {
    const { values, declared } = config.resolve(alias, user, portOverride, sessionType)
    const port = Number(portOverride) || Number(values.port) || options.defaultPort || 22
    const username = values.user || options.defaultUsername || config.localUser
    const tokens = sshPathTokens(alias, values, port, username, config.localUser)
    const rawFiles = values.identityfile || []
    const files = rawFiles.map(file => expandSshPath(file, tokens)).filter(file => file && file !== 'none')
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
      certificateFile: '',
      proxyJumpList: []
    }
    const bookmark = sshConfigHostToBookmark(host, { hosts, defaults })
    // Imported certificates are snapshots. A missing optional certificate
    // must leave the configured identities available for ordinary signing.
    for (const raw of values.certificatefile || []) {
      const file = expandSshPath(raw, tokens)
      if (!file || file === 'none') continue
      try {
        const expanded = /^~(?:$|[/\\])/.test(file) ? path.resolve(os.homedir(), file.slice(2)) : file
        bookmark.certificate = fs.readFileSync(expanded, 'utf8')
        break
      } catch (err) {
        console.warn('could not import SSH certificate', file, err.message)
      }
    }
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
        const endpoint = resolveEndpoint(alias, user, match[3], 'none')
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

  function importAlias (alias) {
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
  }
  return [...config.aliases].flatMap(alias => {
    try {
      return importAlias(alias)
    } catch (err) {
      if (!(err instanceof UnresolvedSshConfig)) throw err
      console.warn('skipping SSH bookmark', alias, err.message)
      return []
    }
  })
}
