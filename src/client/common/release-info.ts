import dayjs from 'dayjs'
import normalizeReleaseTag from './normalize-release-tag.ts'

// The update mirrors can return arbitrary HTTP payloads, including a
// successful HTML error page or a partially populated asset list.
function record (value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Day.js treats undefined as now and normalizes invalid calendar days.
function releaseDate (timestamp: unknown) {
  if (typeof timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):|$)/.test(timestamp)) return
  if (!Number.isFinite(Date.parse(timestamp))) return
  const day = timestamp.slice(0, 10)
  if (new Date(day).toISOString().slice(0, 10) !== day) return
  return dayjs(timestamp).format('YYYY-MM-DD')
}

interface ReleaseAsset {
  name: string
  browser_download_url: string
}

// Both mirrors publish GitHub release metadata. The browser opens this URL
// directly or uses its last two path components to construct a mirror URL.
function isReleaseAsset (item: unknown, releaseTag: unknown): item is ReleaseAsset {
  if (!record(item) || typeof item.name !== 'string' || !/^[\w.-]+$/.test(item.name)) return false
  const url = item.browser_download_url
  if (typeof url !== 'string') return false
  const tag = normalizeReleaseTag(url.split('/').at(-2))
  if (!tag || (releaseTag != null && tag !== normalizeReleaseTag(releaseTag))) return false
  return item.name.startsWith('electerm-' + tag.slice(1) + '-') &&
    url === 'https://github.com/electerm/electerm/releases/download/' + tag + '/' + item.name
}

export function readRelease (payload: unknown) {
  if (!record(payload) || !record(payload.release)) return
  const { body, published_at: publishedAt, assets } = payload.release
  if (body != null && typeof body !== 'string') return
  const tag = payload.release.tag_name
  const downloads = Array.isArray(assets)
    ? assets.filter((item: unknown): item is ReleaseAsset => isReleaseAsset(item, tag))
    : []
  return { body: body ?? '', date: releaseDate(publishedAt), downloads }
}
