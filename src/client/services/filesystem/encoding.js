/** @param {Uint8Array} bytes */
export function encodeUint8Array (bytes) {
  let str = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    str += String.fromCharCode(bytes[i])
  }
  return btoa(str)
}

/** @param {string} base64 */
export function decodeBase64String (base64) {
  const str = atob(base64)
  const bytes = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i)
  }
  return bytes
}
