/**
 * convert mode / permission converter
 * (33188).toString(8) => 100644
 */

/**
 * digit to permission
 * @param {string} _d
 * @return {object} {read: Boolean, write: Boolean, exec: Boolean}
 */

function digit2permission (_d) {
  const d = Number(_d)
  return {
    read: Boolean(d & 4),
    write: Boolean(d & 2),
    exec: Boolean(d & 1)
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
  const str = mode.toString(8).padStart(3, '0')
  const len = str.length
  const perms = str.slice(len - 3, len).split('')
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
