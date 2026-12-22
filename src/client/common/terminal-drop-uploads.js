import { droppedFilePath } from './resolve.js'

// SFTP sends an array even for a single file. Accept legacy single rows
// too, and reject incomplete drops before constructing terminal input.
export function terminalDropFiles (payload) {
  let data
  try {
    data = JSON.parse(payload)
  } catch {
    return []
  }
  const files = Array.isArray(data) ? data : [data]
  if (files.some(f => !f?.name || typeof f.name !== 'string' || typeof f.path !== 'string')) return []
  return files.map(f => ({
    path: droppedFilePath(f),
    isRemote: f.type !== 'local'
  }))
}

export const terminalDropUploads = [
  { command: 'trz', protocol: 'trz', action: 'rename' },
  { command: 'trz -y', protocol: 'trz', action: 'overwrite' },
  { command: 'rz', protocol: 'rz' },
  { command: 'rz -E', protocol: 'rz', action: 'rename' },
  { command: 'rz -y', protocol: 'rz', action: 'overwrite' }
]

export function terminalDropOptions (translate, isSerial = false, remote = false) {
  const inputOnly = { value: 'inputOnly', label: translate('inputOnly') }
  if (remote) return [inputOnly]
  const uploads = isSerial
    ? [{ value: 'xmodem', label: 'XMODEM' }]
    : terminalDropUploads.map(({ command, protocol, action }) => ({
      value: command,
      label: action ? `${protocol} ${translate(action)}` : protocol
    }))
  return [...uploads, inputOnly]
}
