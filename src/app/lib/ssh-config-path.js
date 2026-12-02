const os = require('os')
const { createHash } = require('crypto')

// An imported bookmark captures the host, port and user resolved for this
// endpoint, including user@host:port overrides on individual jump hosts.
function sshPathTokens (alias, values, port, user, localUser) {
  const localHost = os.hostname()
  const host = (values.hostname || alias).replace(/%[%h]/g, token => token === '%%' ? '%' : alias)
  const jump = values.proxyjump === 'none' ? '' : values.proxyjump || ''
  return {
    '%': '%',
    C: createHash('sha1').update(localHost + host + port + user + jump).digest('hex'),
    d: os.homedir(),
    h: host,
    i: String(process.getuid?.() ?? -1),
    j: jump,
    k: values.hostkeyalias || alias,
    l: localHost,
    L: localHost.split('.')[0],
    n: alias,
    p: String(port),
    r: user,
    u: localUser
  }
}

function expandSshPath (file, tokens) {
  if (!file) return file
  let missing = false
  const expanded = file.replace(/%([%CdhijkLlnpru])|\$\{(\w+)\}/g, (_, token, variable) => {
    if (token) return tokens[token]
    if (process.env[variable] !== undefined) return process.env[variable]
    missing = true
    return ''
  })
  return missing ? undefined : expanded
}

module.exports = { expandSshPath, sshPathTokens }
