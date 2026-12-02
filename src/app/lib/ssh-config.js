const { loadSshConfig, resolveHost, sshConfigHostToBookmark, sshConfigToBookmarks } = require('ssh-config-loader')

const defaultIdentities = ['rsa', 'ecdsa', 'ecdsa_sk', 'ed25519', 'ed25519_sk'].map(type => '~/.ssh/id_' + type)

module.exports = function loadBookmarks (options) {
  const { hosts, defaults } = loadSshConfig(options)
  for (const host of [...hosts, defaults]) {
    if (host?.identitiesOnly) host.identitiesOnly = host.identitiesOnly.toLowerCase()
  }
  const bookmarks = sshConfigToBookmarks(hosts, { hosts, defaults })
  function matchingEntries (alias) {
    const exact = hosts.find(host => host.host === alias)
    const patterns = hosts.filter(host => host !== exact && resolveHost([host], alias))
      .sort((a, b) => a.host.length - b.host.length)
    return [exact, ...patterns, defaults].filter(Boolean)
  }

  function configureIdentity (bookmark, entries) {
    // The converter represents IdentitiesOnly by disabling the agent. Keep
    // its normal bookmark conversion, but recover the allowed IdentityFiles.
    if (bookmark.useSshAgent === false) {
      const files = entries.flatMap(host => host?.identityFileList || [])
      bookmark.identityFiles = files.length ? files.filter(file => file !== 'none') : defaultIdentities
      // Retain the source path for a deliberate file-key fallback. A public
      // IdentityFile can select an agent key without any private file at all.
      delete bookmark.privateKey
      delete bookmark.privateKeyPath
      const privateFile = files.find(file => file !== 'none' && !file.endsWith('.pub'))
      if (privateFile) bookmark.privateKeyPath = privateFile
      bookmark.useSshAgent = bookmark.sshAgent !== 'none'
    }
    if (bookmark.sshAgent === 'none') bookmark.useSshAgent = false
  }
  for (const bookmark of bookmarks) {
    const entries = matchingEntries(bookmark.title)
    configureIdentity(bookmark, entries)
    if (!bookmark.connectionHoppings) continue
    const jumps = entries.find(host => host.proxyJumpList?.length).proxyJumpList
    bookmark.connectionHoppings = bookmark.connectionHoppings.map((hop, index) => {
      const target = jumps[index]
      const match = /^(?:(.+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(target)
      const alias = match ? match[2].replace(/^\[|\]$/g, '') : target
      const host = hosts.find(host => host.host === alias) || { host: alias }
      const resolved = sshConfigHostToBookmark(host, { hosts, defaults })
      configureIdentity(resolved, matchingEntries(alias))
      // A hop is a single endpoint. Its own ProxyJump list is not part of
      // the explicit chain being imported here.
      const { connectionHoppings, hasHopping, ...endpoint } = resolved
      return {
        ...endpoint,
        id: hop.id,
        username: match?.[1] || endpoint.username || hop.username,
        port: Number(match?.[3]) || endpoint.port,
        useSshAgent: endpoint.useSshAgent !== false,
        sshAgent: endpoint.sshAgent || ''
      }
    })
  }
  return bookmarks
}
