// Shared by the approval dialog and the persisted tool-call transcript.
export function redactCredential (key, value) {
  if (/^(password|passphrase|privateKey|certificate|apiKey|accessToken|token|secret)$/i.test(key)) {
    return '••••'
  }
  if (typeof value === 'string' && (key === 'url' || key === 'proxy')) {
    return value.replace(/(:\/\/[^:/?#@]*:)[^/?#]*@/, '$1••••@')
  }
  return value
}
