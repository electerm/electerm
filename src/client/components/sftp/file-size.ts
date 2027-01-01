import { filesize } from 'filesize'

export function formatFileSize (value: number | string | null | undefined, unit?: string, includeBytes = false) {
  const bytes = Number(value) || 0
  const exact = `${bytes} B`
  if (unit === 'bytes') return exact
  const size = unit === 'iec' ? filesize(bytes, { standard: 'iec' }) : filesize(bytes)
  return includeBytes && size !== exact ? `${size} (${exact})` : size
}
