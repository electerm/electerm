import { redactStartupCredentials } from './redact-startup-credentials.js'

const bookmarkSensitiveFields = [
  'password', 'privateKey', 'privateKeyPath', 'identityFiles', 'passphrase', 'certificate',
  'certificatePath', 'proxy', 'connectionHoppings', 'sshTunnels'
]
const bookmarkFeatureFields = [
  'connectionHoppings', 'sshTunnels', 'quickCommands', 'runScripts'
]

export function sanitizeBookmark (b) {
  const safe = Object.fromEntries(
    Object.entries(b).filter(([k]) => !bookmarkSensitiveFields.includes(k))
  )
  for (const key of bookmarkFeatureFields) {
    if (Array.isArray(b[key]) && b[key].length) {
      safe[`has${key.charAt(0).toUpperCase() + key.slice(1)}`] = true
    }
  }
  return JSON.parse(JSON.stringify(safe, redactStartupCredentials))
}
