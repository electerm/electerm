import { statusMap, terminalFtpType, terminalRdpType } from './constants/connection.ts'
import { canUseNativeRdp } from './platform.js'

interface SessionTab {
  isTransporting?: boolean
  type?: string
  nativeRdp?: boolean
  status?: string
  sftpCreated?: boolean
}

/**
 * Would closing this tab end something: a live session or a file transfer?
 */
export function isTabInUse (tab: SessionTab) {
  if (tab.isTransporting) return true
  // The external RDP client keeps running without its tab.
  if (tab.type === terminalRdpType && tab.nativeRdp && canUseNativeRdp()) return false
  if (tab.status === statusMap.success) return true
  // FTP tabs keep their initial status after connecting.
  return tab.type === terminalFtpType && !!tab.sftpCreated && tab.status !== statusMap.error
}
