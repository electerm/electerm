import dangerousSessionFields from './dangerous-session-fields.js'

// Mirrors the MCP/AI write denylist: a caller that may not set a field must not read it.
const bookmarkSensitiveFields = new Set([
  'password', 'privateKey', 'privateKeyPath', 'identityFiles', 'passphrase', 'certificate',
  'certificatePath', 'proxy', 'connectionHoppings', 'sshTunnels',
  ...dangerousSessionFields
])
// Hidden fields still advertise presence, so the model can reason without seeing values.
const bookmarkFeatureFields = [
  'connectionHoppings', 'sshTunnels', 'quickCommands', 'runScripts',
  'watchers', 'triggers', 'interactiveValues', 'setEnv'
]

function filled (value) {
  if (Array.isArray(value)) {
    return value.length > 0
  }
  if (typeof value === 'string') {
    return value.trim() !== ''
  }
  return value !== undefined && value !== null
}

export function sanitizeBookmark (b) {
  const flags = {}
  for (const key of bookmarkFeatureFields) {
    if (filled(b[key])) {
      flags[`has${key.charAt(0).toUpperCase() + key.slice(1)}`] = true
    }
  }
  const safe = JSON.parse(JSON.stringify(b, function (key, value) {
    if (bookmarkSensitiveFields.has(key)) return undefined
    if (key === 'response' && this.type === 'expect') return undefined
    return value
  }))
  return { ...safe, ...flags }
}
