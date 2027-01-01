import { buildConst } from '../build-const.ts'

export const unexpectedPacketErrorDesc = 'Unexpected packet'

export const statusMap = buildConst([
  'default',
  'success',
  'error',
  'processing',
  'warning'
])

export const terminalRemoteType = 'electerm-remote'
export const terminalRemoteLabel = 'Electerm Remote'
export const terminalSshConfigType = 'ssh-config'
export const terminalWebType = 'web'
export const terminalRdpType = 'rdp'
export const terminalVncType = 'vnc'
export const terminalSerialType = 'serial'
export const terminalTelnetType = 'telnet'
export const terminalLocalType = 'local'
export const terminalFtpType = 'ftp'
export const terminalSpiceType = 'spice'

export const connectionMap = buildConst([
  'ssh',
  terminalTelnetType,
  terminalSerialType,
  terminalLocalType,
  terminalWebType,
  terminalRdpType,
  terminalVncType,
  terminalRemoteType,
  terminalFtpType,
  terminalSpiceType
])

export const authTypeMap = buildConst([
  'password',
  'privateKey',
  'profiles'
])

export type ConnectionType = keyof typeof connectionMap
export type ConnectionStatus = keyof typeof statusMap
export type AuthType = keyof typeof authTypeMap

export const remoteDesktopTypes: ReadonlySet<string> = new Set([terminalRdpType, terminalVncType, terminalSpiceType, terminalRemoteType])
