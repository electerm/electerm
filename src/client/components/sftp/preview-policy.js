// The server also enforces the preview ceiling against the actual stream.
export function remoteFileMode (bytes) {
  if (!Number.isFinite(bytes) || bytes < 0 || bytes > 16 * 1024 * 1024) return 'download'
  return bytes > 3 * 1024 * 1024 ? 'preview' : 'edit'
}
