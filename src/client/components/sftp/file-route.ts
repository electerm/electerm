import type Sftp from './sftp-entry'

// Older workers don't identify the route. In that case only the original
// open file channel can safely perform a direct copy or move.
export function fileRoute (client: Sftp['sftp']) {
  if (client?.ws?.connected === false) return
  return client?.account?.fileRoute || client?.id
}
