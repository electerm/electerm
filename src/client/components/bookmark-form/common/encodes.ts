const encodes = [
  'utf-8',
  'gbk',
  'gb2312',
  'gb18030',
  'hz-gb-2312',
  'big5',
  'euc-jp',
  'iso-2022-jp',
  'shift-jis',
  'euc-kr',
  'iso-2022-kr',
  'utf-16be',
  'utf-16le',
  'ibm866',
  'iso-8859-2',
  'iso-8859-3',
  'iso-8859-4',
  'iso-8859-5',
  'iso-8859-6',
  'iso-8859-7',
  'iso-8859-8',
  'iso-8859-8i',
  'iso-8859-10',
  'iso-8859-13',
  'iso-8859-14',
  'iso-8859-15',
  'iso-8859-16',
  'koi8-r',
  'koi8-u',
  'macintosh',
  'windows-874',
  'windows-1250',
  'windows-1251',
  'windows-1252',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'x-mac-cyrillic',
  'x-user-defined',
  'replacement'
]

export default encodes

export function supportsTerminalEncoding (label?: string | null) {
  try {
    return Boolean(new TextDecoder(label || 'utf-8').encoding)
  } catch {
    return false
  }
}

export const terminalEncodings = encodes.filter(supportsTerminalEncoding)

// Serial framing, line endings and the byte views use ASCII control bytes.
// Exclude UTF-16 and labels without an iconv-lite encoder on the server.
const unsupportedSerial = new Set([
  'utf-16be', 'utf-16le', 'hz-gb-2312', 'iso-2022-jp', 'iso-2022-kr',
  'x-mac-cyrillic', 'x-user-defined', 'replacement'
])

export const serialEncodes = terminalEncodings.filter(label => !unsupportedSerial.has(label))
export const serialEncodingOptions = serialEncodes.map(value => ({ value, label: value.toUpperCase() }))

// Imported bookmarks can use aliases such as shift_jis. Keep explicit menu
// labels (GB2312 and GBK share a decoder) and map aliases to the first match.
const serialLabels = new Map<string, string>()
for (const label of serialEncodes) {
  const name = new TextDecoder(label).encoding
  if (!serialLabels.has(name)) serialLabels.set(name, label)
}

export function serialEncoding<F extends string | null = string> (label?: unknown, fallback?: F): string | NoInfer<F> {
  const invalid = fallback === undefined ? 'utf-8' : fallback
  if (typeof label !== 'string' || !label) return invalid
  const value = label.trim().toLowerCase()
  if (serialEncodes.includes(value)) return value
  try {
    return serialLabels.get(new TextDecoder(value).encoding) || invalid
  } catch {
    return invalid
  }
}
