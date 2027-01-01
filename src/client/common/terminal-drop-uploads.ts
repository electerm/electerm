import { fileEntryPath } from './resolve.js'

interface DropFile {
  name: string
  path: string
  type?: unknown
}

function isDropFile (file: unknown): file is DropFile {
  return !!file && typeof file === 'object' &&
    'name' in file && typeof file.name === 'string' && !!file.name &&
    'path' in file && typeof file.path === 'string'
}

// SFTP sends an array even for a single file. Accept legacy single rows
// too, and reject incomplete drops before constructing terminal input.
export function terminalDropFiles (payload: string): Array<{ path: string, isRemote: boolean }> {
  let data: unknown
  try {
    data = JSON.parse(payload)
  } catch {
    return []
  }
  const files: unknown[] = Array.isArray(data) ? data : [data]
  if (!files.every(isDropFile)) return []
  return files.map(({ type, path, name }) => ({
    path: fileEntryPath({ type, path, name }),
    isRemote: type !== 'local'
  }))
}

export const terminalDropUploads = [
  { command: 'trz', protocol: 'trz', action: 'rename' },
  { command: 'trz -y', protocol: 'trz', action: 'overwrite' },
  { command: 'rz', protocol: 'rz' },
  { command: 'rz -E', protocol: 'rz', action: 'rename' },
  { command: 'rz -y', protocol: 'rz', action: 'overwrite' }
]

export function terminalDropOptions (translate: (key: string) => string, isSerial = false, remote = false) {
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
