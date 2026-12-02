const { loadSshConfig, resolveHost, sshConfigToBookmarks } = require('ssh-config-loader')

const defaultIdentities = ['rsa', 'ecdsa', 'ecdsa_sk', 'ed25519', 'ed25519_sk'].map(type => '~/.ssh/id_' + type)

module.exports = function loadBookmarks (options) {
  const { hosts, defaults } = loadSshConfig(options)
  for (const host of [...hosts, defaults]) {
    if (host?.identitiesOnly) host.identitiesOnly = host.identitiesOnly.toLowerCase()
  }
  const bookmarks = sshConfigToBookmarks(hosts, { hosts, defaults })
  for (const bookmark of bookmarks) {
    // The converter represents IdentitiesOnly by disabling the agent. Keep
    // its normal bookmark conversion, but recover the allowed IdentityFiles.
    if (bookmark.useSshAgent === false) {
      const entries = hosts.filter(host => resolveHost([host], bookmark.title))
      const files = [...entries, defaults].flatMap(host => host?.identityFileList || [])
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
  return bookmarks
}
