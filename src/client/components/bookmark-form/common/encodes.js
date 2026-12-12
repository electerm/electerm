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

export function supportsTerminalEncoding (label) {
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

export function serialEncoding (label) {
  const value = typeof label === 'string' && label.toLowerCase()
  return serialEncodes.includes(value) ? value : 'utf-8'
}
