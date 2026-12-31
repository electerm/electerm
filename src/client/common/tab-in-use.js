import { canUseNativeRdp } from './platform.js'

/**
 * Would closing this tab end something: a live session or a file transfer?
 *
 * The status and type names are spelled out because constants.js can not be
 * loaded under plain node.
 * @param {object} tab
 * @returns {boolean}
 */
export function isTabInUse (tab) {
  if (tab.isTransporting) return true
  // The external RDP client keeps running without its tab.
  if (tab.type === 'rdp' && tab.nativeRdp && canUseNativeRdp()) return false
  if (tab.status === 'success') return true
  // FTP tabs keep their initial status after connecting.
  return tab.type === 'ftp' && !!tab.sftpCreated && tab.status !== 'error'
}
