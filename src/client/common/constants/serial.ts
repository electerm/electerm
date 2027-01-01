export const commonBaudRates = [
  110,
  300,
  1200,
  2400,
  4800,
  9600,
  14400,
  19200,
  38400,
  57600,
  115200
] as const

export const commonDataBits = [
  8, 7, 6, 5
] as const

export const commonStopBits = [
  1, 2
] as const

export const commonParities = [
  'none', 'even', 'mark', 'odd', 'space'
] as const

export const commonTxLineEndings = [
  { value: '\r', label: 'CR' },
  { value: '\n', label: 'LF' },
  { value: '\r\n', label: 'CR+LF' }
] as const

export const commonRxLineEndings = [
  { value: 'none', label: 'None' },
  { value: 'lf_to_crlf', label: 'LF→CRLF' },
  { value: 'cr_to_crlf', label: 'CR→CRLF' }
] as const

// backward compat alias
export const commonLineEndings = commonTxLineEndings
