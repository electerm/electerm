/**
 * convert mode / permission converter
 * (33188).toString(8) => 100644
 */

import parseInt10 from './parse-int10.ts'

interface Permission {
  read: boolean
  write: boolean
  exec: boolean
}

function digit2permission (_d: string): Permission {
  const d = parseInt10(_d)
  const arr = d.toString(2).padStart(3, '0').split('')
  const [rr, ww, xx] = arr
  const read = rr === '1'
  const write = ww === '1'
  const exec = xx === '1'
  return {
    read,
    write,
    exec
  }
}

function permission2digit ({
  read,
  write,
  exec
}: Permission) {
  const arr = [
    read ? '1' : '0',
    write ? '1' : '0',
    exec ? '1' : '0'
  ]
  return Number('0b' + arr.join('')).toString()
}

export function mode2permission (mode: number | string) {
  const perms = mode.toString(8).slice(-3).padStart(3, '0')
  const permNames = [
    'owner',
    'group',
    'other'
  ] as const
  return permNames.map((name, i) => {
    return {
      name,
      permission: digit2permission(perms[i])
    }
  })
}

export function permission2mode (arr: ReadonlyArray<{ permission: Permission }>) {
  return arr.reduce((prev, { permission }) => {
    return prev + permission2digit(permission)
  }, '')
}

/**
 * The permission editor only switches rwx, so a folder keeps its setuid,
 * setgid and sticky bits. Files are saved with the three digits alone.
 * For example, a setgid folder with permission '775' keeps mode '2775'.
 */
export function keepFolderSpecialBits (permission: string, { mode, isDirectory }: { mode: number, isDirectory: boolean }) {
  const special = isDirectory ? (mode >> 9) & 7 : 0
  return special ? special + permission : permission
}
