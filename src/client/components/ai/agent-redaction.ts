// Shared by the approval dialog and the persisted tool-call transcript.
export const credentialMask = '••••'

export function redactCredential (key: string, value: unknown) {
  if (/^(password|passphrase|privateKey|certificate|apiKey|accessToken|token|secret)$/i.test(key)) {
    return credentialMask
  }
  if (typeof value === 'string' && value.includes('@') &&
    (key === 'url' || key === 'proxy' || (key === 'title' && /^https?:\/\//i.test(value)))) {
    try {
      const url = new URL(value)
      if (url.host) {
        if (!url.password) return value
        // The URL parser encodes delimiters inside the username and password.
        const prefix = url.protocol + '//' + url.username + ':'
        return prefix + credentialMask + url.href.slice(prefix.length + url.password.length)
      }
    } catch {
      // An unparseable address can still contain credentials.
    }
    return credentialMask
  }
  return value
}
