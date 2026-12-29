// Only a complete drive component denotes a Windows path in the panel.
export function sftpPathForTerminal (path) {
  if (!/^\/[a-z]:($|\/)/i.test(path)) return path
  return path.slice(1, 3) + '\\' + path.slice(4).replace(/\//g, '\\')
}

// Only an explicit address or configured starting directory can use mixed
// separators. A slash-prefixed cwd from the server is already a remote path.
export default function normalizeRemotePath (path) {
  if (/^\/[a-z]:\\/i.test(path)) path = path.replace(/\\/g, '/')
  return normalizeRemoteCwd(path)
}

export function normalizeRemoteCwd (path) {
  if (!path) return path
  if (/^[a-z]:/i.test(path)) path = '/' + path.replace(/\\/g, '/')
  return path.replace(/\/+$/, '') || '/'
}
