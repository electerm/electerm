/**
 * Read-only client for the widgets.electerm.org registry.
 *
 * The registry is fetched through the app's own ws fetch proxy (the same path
 * update checks use), so it honours the user's proxy setting and needs no CORS
 * opening in the renderer. Nothing here writes to the site: the site has no
 * login and no write API in P0.
 *
 * The site is treated as untrusted input: every field is type checked, and the
 * detail URL is built from the widget id rather than from a URL in the index,
 * so a tampered index cannot make the app fetch an arbitrary address.
 */

import type { RegistryRecord } from '../types/ipc'
import fetchFromServer from './fetch-from-server'
import {
  currentLang,
  localizeRegistryWidget,
  sanitizeWidgetI18n
} from './widget-i18n'

const BASE = window.et.widgetRegistryUrl || 'https://widgets.electerm.org/api/v1'
const TIMEOUT = 15000
const ID = /^[a-z0-9-]+$/
const SHA = /^[a-f0-9]{40}$/
const DIGEST = /^sha256:[a-f0-9]{64}$/

type RegistrySummary = Omit<RegistryRecord, 'files'> & Record<string, unknown>
type Labels = Map<string, string>

function isRecord (value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function str (value: unknown, max = 500) {
  return typeof value === 'string' && value.length <= max ? value : ''
}

// Use the first spelling in the index for a label, so "SFTP" and "sftp"
// share a filter without losing the registry's capitalization.
function sanitizeLabels (values: unknown, labels: Labels) {
  if (!Array.isArray(values)) return []
  const result = new Set<string>()
  for (const value of values.slice(0, 32)) {
    const label = str(value, 100).trim()
    if (!label) continue
    const key = label.toLowerCase()
    if (!labels.has(key)) labels.set(key, label)
    result.add(labels.get(key)!)
  }
  return [...result]
}

async function loadJson (path: string) {
  const data = await fetchFromServer({
    action: 'fetch',
    options: {
      method: 'GET',
      url: `${BASE}${path}`,
      timeout: TIMEOUT,
      headers: { Accept: 'application/json' }
    },
    proxy: window.store && window.store.getProxySetting
      ? window.store.getProxySetting()
      : undefined
  }, { silent: true })
  const payload: unknown = typeof data === 'string' ? JSON.parse(data) : data
  if (!isRecord(payload)) {
    throw new Error('the widget registry returned an unusable response')
  }
  return payload
}

function isSummary (item: unknown): item is RegistrySummary {
  return isRecord(item) &&
    typeof item.id === 'string' && ID.test(item.id) &&
    typeof item.ref === 'string' && SHA.test(item.ref) &&
    typeof item.digest === 'string' && DIGEST.test(item.digest) &&
    item.status === 'public'
}

function isRevocation (item: unknown): item is { id: string, ref?: unknown, reason?: unknown } {
  return isRecord(item) && typeof item.id === 'string' && ID.test(item.id)
}

function isWidgetRecord (record: unknown, id: string): record is RegistryRecord {
  return isSummary(record) && record.id === id && Array.isArray(record.files)
}

function sanitizeSummary (item: RegistrySummary, categories: Labels, tags: Labels) {
  return {
    id: item.id,
    ref: item.ref,
    digest: item.digest,
    host: str(item.host, 100),
    owner: str(item.owner, 100),
    repo: str(item.repo, 200),
    subdir: str(item.subdir, 200),
    version: str(item.version, 64),
    name: str(item.name, 200) || item.id,
    description: str(item.description, 2000),
    categories: sanitizeLabels(item.categories, categories),
    tags: sanitizeLabels(item.tags, tags),
    i18n: sanitizeWidgetI18n(item.i18n),
    author: str(item.author, 200),
    license: str(item.license, 100),
    homepage: str(item.homepage, 500),
    sourceUrl: str(item.sourceUrl, 500),
    fileCount: Number.isInteger(item.fileCount) ? item.fileCount as number : 0,
    totalSize: Number.isInteger(item.totalSize) ? item.totalSize as number : 0
  }
}

/** Index + revocation list. A broken revocation list must not break browsing. */
export async function loadWidgetRegistry () {
  const [index, revoked] = await Promise.all([
    loadJson('/index.json'),
    loadJson('/revocations.json').catch(() => ({ revocations: [] }))
  ])
  const lang = currentLang()
  const categories: Labels = new Map()
  const tags: Labels = new Map()
  const widgets = Array.isArray(index.widgets)
    ? index.widgets
      .filter(isSummary)
      .map(item => localizeRegistryWidget(sanitizeSummary(item, categories, tags), lang))
    : []
  const revocations = Array.isArray(revoked.revocations)
    ? revoked.revocations
      .filter(isRevocation)
      .map(item => ({ id: item.id, ref: str(item.ref, 64), reason: str(item.reason, 500) }))
    : []
  return { widgets, revocations, categories: [...categories.values()], tags: [...tags.values()] }
}

/**
 * Fetch the full record (with the file list) and install it. The main process
 * validates the record again, downloads the pinned commit and hashes every
 * file before copying anything into the widgets folder.
 */
export async function installRegistryWidget (id: string, overwrite = false) {
  if (typeof id !== 'string' || !ID.test(id)) {
    throw new Error('invalid widget id')
  }
  const record = await loadJson(`/widgets/${encodeURIComponent(id)}.json`)
  if (!isWidgetRecord(record, id)) {
    throw new Error('the widget registry returned an unusable widget record')
  }
  return window.pre.runGlobalAsync('importWidgetFromRegistry', record, !!overwrite)
}

type RegistrySource = Pick<ReturnType<typeof sanitizeSummary>, 'host' | 'owner' | 'repo' | 'ref'> & { sourceUrl?: string }

export const registrySourceUrl = (record: RegistrySource) => {
  return record.sourceUrl || `https://${record.host}/${record.owner}/${record.repo}/tree/${record.ref}`
}
