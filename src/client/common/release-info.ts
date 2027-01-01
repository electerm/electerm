// The update mirrors can return arbitrary HTTP payloads, including a
// successful HTML error page or a partially populated asset list.
function record (value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function readRelease (payload: unknown) {
  if (!record(payload) || !record(payload.release)) return
  const { body, published_at: publishedAt, assets } = payload.release
  if (body != null && typeof body !== 'string') return
  const downloads = Array.isArray(assets)
    ? assets.filter((item: unknown): item is { name: string, browser_download_url: string } =>
      record(item) && typeof item.name === 'string' && typeof item.browser_download_url === 'string')
    : []
  return { body: body ?? '', publishedAt: typeof publishedAt === 'string' ? publishedAt : undefined, downloads }
}
