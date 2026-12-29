// Remote paths belong to a connection, even when two sessions have the
// same host name. Never fall back to moving files on the destination server
// if the source was closed while dragging.
export function dropRoute (files, toType, target, tabs) {
  const [first] = files
  if (!first || files.some(f => f.type !== first.type || f.tabId !== first.tabId)) return null
  if (first.type !== 'remote' || first.tabId === target.id) return { tab: target }
  const source = tabs?.find(tab => tab.id === first.tabId && tab.host === first.host)
  if (!source) return null
  return { tab: source, remoteToRemote: toType === 'remote' }
}
