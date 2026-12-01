const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// This key orders server wall-clock fields. It never goes to the date formatter.
function calendarKey (year, month, day, hour = 0, minute = 0) {
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59) return
  const key = Date.UTC(year, month - 1, day, hour, minute)
  if (new Date(key).getUTCDate() === Number(day)) return key
}

export function ftpListTimeSortKey (raw, referenceDate) {
  if (!raw) return
  const unix = /^(?:([a-z]{3})\s+(\d{1,2})|(\d{1,2})\s+([a-z]{3}))\s+(?:(\d{4})|(\d{1,2}):(\d{2}))$/i.exec(raw)
  if (unix) {
    const month = months.indexOf((unix[1] || unix[4]).toLowerCase()) + 1
    const day = unix[2] || unix[3]
    if (unix[5]) return calendarKey(unix[5], month, day)
    // Unix LIST omits the year on recent files. Allow a day for timezone differences.
    const today = referenceDate ?? new Date()
    const year = today.getUTCFullYear()
    const key = calendarKey(year, month, day, unix[6], unix[7])
    return key > today.getTime() + 86400000
      ? calendarKey(year - 1, month, day, unix[6], unix[7])
      : key
  }

  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(raw)
  if (iso) return calendarKey(iso[1], iso[2], iso[3], iso[4], iso[5])

  const dos = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4}|\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(raw)
  if (!dos) return
  let year = Number(dos[3])
  if (dos[3].length === 2) year += year >= 70 ? 1900 : 2000
  let hour = Number(dos[4])
  if (dos[6]) {
    if (hour < 1 || hour > 12) return
    hour = hour % 12 + (dos[6].toUpperCase() === 'PM' ? 12 : 0)
  }
  return calendarKey(year, dos[1], dos[2], hour, dos[5])
}

export function compareModifyTimes (a, b) {
  const left = a.modifyTime ?? a.modifyTimeSortKey
  const right = b.modifyTime ?? b.modifyTimeSortKey
  if (left == null) return right == null ? 0 : 1
  if (right == null) return -1
  return left - right
}
