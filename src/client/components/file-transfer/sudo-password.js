// Bind the encrypted payload to the destination as well as its storage key.
export function passwordKey ({ host, port, username }) {
  if (!host || !username || window.et.isWebApp) return null
  return 'sftp:sudo:' + JSON.stringify([host, String(port || 22), username])
}

export async function readPassword (key) {
  const encrypted = window.localStorage.getItem(key)
  if (!encrypted?.startsWith('v2:safe:')) return ''
  const plain = await window.pre.runGlobalAsync('safeDecrypt', encrypted)
  const record = JSON.parse(plain)
  return record.key === key ? record.password : ''
}

// Encrypt before handing off to the transfer. Commit only on successful upload.
export async function preparePassword (key, password) {
  const plain = JSON.stringify({ key, password })
  const encrypted = await window.pre.runGlobalAsync('safeEncrypt', plain)
  if (!encrypted?.startsWith('v2:safe:')) throw new Error('Secure storage unavailable')
  return () => window.localStorage.setItem(key, encrypted)
}
