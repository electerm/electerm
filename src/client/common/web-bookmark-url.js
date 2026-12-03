// Keep the bookmark form and agent aligned with the desktop webview's HTTP(S) policy.
export const webBookmarkUrlPattern = /^[hH][tT][tT][pP][sS]?:\/\/[^\s/\\?#]+[^\s\\]*$/

export function parseWebBookmarkUrl (value) {
  if (!webBookmarkUrlPattern.test(value)) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}
