/**
 * convert mode / permission converter
 * (33188).toString(8) => 100644
 */

/**
 * digit to permission
 * @param {string} _d
 * @return {object} {read: Boolean, write: Boolean, exec: Boolean}
 */

import parseInt10 from './parse-int10.js'

function digit2permission (_d) {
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

/**
 * permission to digit
 * @param {object}  {read: Boolean, write: Boolean, exec: Boolean}
 * @return {string}
 */
function permission2digit ({
  read,
  write,
  exec
}) {
  const arr = [
    read ? '1' : '0',
    write ? '1' : '0',
    exec ? '1' : '0'
  ]
  return Number('0b' + arr.join('')).toString()
}

/**
 * mode to permission
 * @param {number}  mode
 * @return {array}
 */
export function mode2permission (mode) {
  const perms = mode.toString(8).slice(-3).padStart(3, '0')
  const permNames = [
    'owner',
    'group',
    'other'
  ]
  return permNames.map((name, i) => {
    return {
      name,
      permission: digit2permission(perms[i])
    }
  })
}

/**
 * permission to mode
 * @param {array} arr
 * @return {string} eg, '644'
 */
export function permission2mode (arr) {
  return arr.reduce((prev, { permission }) => {
    return prev + permission2digit(permission)
  }, '')
}

/**
 * The permission editor only switches rwx, so a folder keeps its setuid,
 * setgid and sticky bits. Files are saved with the three digits alone.
 * @param {string} permission eg, '775'
 * @param {object} file the listed entry, { mode, isDirectory }
 * @return {string} eg, '2775'
 */
export function keepFolderSpecialBits (permission, { mode, isDirectory }) {
  const special = isDirectory ? (mode >> 9) & 7 : 0
  return special ? special + permission : permission
}
