import type { SftpCommands } from '../types/sftp'

type Time = string | number | Date

/**
 * time formatter
 */

function prefix (n: number) {
  const str = '' + n
  if (str.length < 2) {
    return '0' + str
  }
  return str
}

function formatTime (
  time: Time = new Date(),
  format = 'YYYY-MM-DD HH:mm:ss'
) {
  const t = new Date(time)
  const d = t.getDate()
  const y = t.getFullYear()
  const m = t.getMonth()
  const h = t.getHours()
  const mm = t.getMinutes()
  const s = t.getSeconds()
  return format.replace('YYYY', prefix(y))
    .replace('MM', prefix(m + 1))
    .replace('DD', prefix(d))
    .replace('HH', prefix(h))
    .replace('mm', prefix(mm))
    .replace('ss', prefix(s))
}

// FTP provides milliseconds, while SFTP stat attributes use Unix seconds.
export function remoteStatTimes (stat: ReturnType<SftpCommands['stat']>) {
  return {
    accessTime: stat.accessTime ?? (Number.isFinite(stat.atime) ? stat.atime! * 1000 : undefined),
    modifyTime: stat.modifyTime ?? (Number.isFinite(stat.mtime) ? stat.mtime! * 1000 : undefined),
    rawModifyTime: stat.rawModifyTime
  }
}

export function formatFileTime (value?: Time | null, rawServerTime?: string | null) {
  if (value != null && Number.isFinite(new Date(value).getTime())) return formatTime(value)
  return rawServerTime ? `${rawServerTime} (${window.translate('remote')})` : '—'
}

export default formatTime
