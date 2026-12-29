export function webdavOrigin (address) {
  try {
    const url = new URL(address)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin
  } catch {}
  return ''
}

// Older configurations kept the URL and credentials in the same record.
// Bind those credentials to that record's current origin when its address or login is next saved.
export function bindWebdavCredentials (current, next, enteredOrigin) {
  const origin = webdavOrigin(next.webdavServerUrl)
  const previous = current.webdavAuthOrigin ?? webdavOrigin(current.webdavServerUrl)
  const hasPreviousAccount = !!(current.webdavUsername || current.webdavPassword)
  const reauthenticated = enteredOrigin === origin && next.webdavUsername && next.webdavPassword
  const hasAccount = !!(next.webdavUsername || next.webdavPassword)
  if ((hasAccount && !origin) || (hasPreviousAccount && origin !== previous && !reauthenticated)) {
    throw new Error('Enter the WebDAV credentials for this server before saving.')
  }
  if (hasAccount) next.webdavAuthOrigin = origin
  else delete next.webdavAuthOrigin
}
