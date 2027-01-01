// Config for each session type to drive rendering
import { connectionMap } from '../../../common/constants'
import type { BookmarkConfigs } from '../../../types/bookmark-form'
import ssh from './ssh'
import remote from './electerm-remote'
import rdp from './rdp'
import vnc from './vnc'
import local from './local'
import telnet from './telnet'
import serial from './serial'
import ftp from './ftp'
import spice from './spice'
import web from './web'

// The bookmark type selector follows this order.
const sessionConfig = {
  [connectionMap.ssh]: { ...ssh, label: 'SSH/SFTP' },
  [remote.type]: remote,
  [connectionMap.rdp]: { ...rdp, label: 'RDP' },
  [connectionMap.vnc]: { ...vnc, label: 'VNC' },
  [connectionMap.local]: local,
  [connectionMap.telnet]: telnet,
  [connectionMap.serial]: serial,
  [connectionMap.ftp]: { ...ftp, label: 'FTP' },
  [connectionMap.spice]: { ...spice, label: 'SPICE' },
  [connectionMap.web]: web
} satisfies BookmarkConfigs

export default sessionConfig
