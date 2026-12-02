const fs = require('fs')
const uid = require('../common/uid')
const SSHConfig = require('ssh-config')
const { getDefaultConfigPath, loadSshConfig, sshConfigHostToBookmark } = require('ssh-config-loader')
const defaultIdentities = require('../common/ssh-default-identities').map(name => '~/.ssh/' + name)

module.exports = function loadBookmarks (options = {}) {
  const { hosts, defaults } = loadSshConfig(options)
  const paths = new Set([options.configPath])
  if (options.includeDefaultPaths !== false) paths.add(getDefaultConfigPath())
  const config = SSHConfig.parse('')
  const aliases = new Set()
  for (const path of paths) {
    if (!path || !fs.statSync(path, { throwIfNoEntry: false })?.isFile()) continue
    for (const line of SSHConfig.parse(fs.readFileSync(path, 'utf8'))) {
      config.push(line)
      if (line.param?.toLowerCase() !== 'host') continue
      const names = Array.isArray(line.value) ? line.value.map(token => token.val) : [line.value]
      for (const name of names) {
        if (name && !name.startsWith('!') && !/[*?]/.test(name)) aliases.add(name)
      }
    }
  }

  function resolveEndpoint (alias, user) {
    // Compute ordered, additive IdentityFiles and first-value scalar options
    // for this alias. Inspecting a configuration must never run Match exec.
    const values = config.compute({ Host: alias, User: user }, { ignoreCase: true, matchExec: false })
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
    return { bookmark, jumps: values.proxyjump }
  }

  return Array.from(aliases, alias => {
    const { bookmark, jumps } = resolveEndpoint(alias)
    if (jumps && jumps !== 'none') {
      bookmark.hasHopping = true
      bookmark.connectionHoppings = jumps.split(',').map(target => {
        const match = /^(?:(.+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(target.trim())
        const host = match ? match[2].replace(/^\[|\]$/g, '') : target.trim()
        const { bookmark: hop } = resolveEndpoint(host, match?.[1])
        return {
          ...hop,
          id: uid(),
          username: hop.username || bookmark.username,
          port: Number(match?.[3]) || hop.port,
          useSshAgent: hop.useSshAgent !== false,
          sshAgent: hop.sshAgent || ''
        }
      })
    }
    return bookmark
  })
}
