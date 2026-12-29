/**
 * format transfer speed
 */

import { filesize } from 'filesize'

const m1 = 1000 * 1000
const k1 = 1000
const sec = 1000
const minute = sec * 60
const hour = minute * 60
const day = hour * 24
const month = day * 30

export default (bytes, startTime) => {
  let now = Date.now()
  if (now <= startTime) {
    now = startTime + 1
  }
  return formatSpeed(bytes / ((now - startTime) / 1000))
}

function formatSpeed (speed) {
  // Pick the unit from the rounded KB/s figure, so 999,960 B/s reads
  // "1.0MB/s" and not "1000.0KB/s"
  const kb = (speed / k1).toFixed(1)
  if (Number(kb) >= 1000) {
    return (speed / m1).toFixed(1) + 'MB/s'
  }
  return kb + 'KB/s'
}

// Sample the queue once for both metrics. A directory's own size isn't the
// size of its contents, so show bytes until the server supplies a total.
export function transferSummary (transfers, now = Date.now()) {
  let speed = 0
  let transferred = 0
  let total = 0
  let known = true
  for (const task of transfers) {
    const bytes = task.transferred || 0
    transferred += bytes
    const size = task.totalBytes === undefined && !task.fromFile?.isDirectory
      ? task.fromFile?.size
      : task.totalBytes
    if (size == null) known = false
    else total += size
    if (task.inited && !task.pausing && !task.error && task.startTime && bytes) {
      speed += bytes * sec / Math.max(1, now - task.startTime)
    }
  }
  const progress = known && total > 0
    ? Math.min(99, Math.floor(100 * transferred / total)) + '%'
    : filesize(transferred)
  return { progress, speed: formatSpeed(speed) }
}

const pad = n => String(n).padStart(2, '0')

function formatTime (ms) {
  const d = Math.floor(ms / day)
  const h = Math.floor((ms - d * day) / hour)
  const m = Math.floor((ms - d * day - h * hour) / minute)
  const s = Math.floor((ms - d * day - h * hour - m * minute) / sec)
  if (ms > month) {
    return '>30d'
  } else if (ms >= day) {
    return `${d}d ${h}:${pad(m)}:${pad(s)}`
  } else if (ms >= hour) {
    return `${h}:${pad(m)}:${pad(s)}`
  } else if (ms >= minute) {
    return `${m}:${pad(s)}`
  } else {
    return Math.floor(ms / 1000) + 's'
  }
}

export const computePassedTime = (startTime) => {
  const allTimeNeed = (Date.now()) - startTime
  return formatTime(allTimeNeed)
}

export const computeLeftTime = (bytes, total, startTime) => {
  if (total === 0) {
    return {
      leftTime: '0s',
      leftTimeInt: 0
    }
  }
  let now = Date.now()
  if (now <= startTime) {
    now = startTime + 1
  }
  const speed = bytes / (now - startTime)
  const allTimeNeed = (total - bytes) / speed
  return {
    leftTime: formatTime(allTimeNeed),
    leftTimeInt: allTimeNeed
  }
}
