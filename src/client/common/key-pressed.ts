type KeyEvent = Pick<globalThis.KeyboardEvent, 'key' | 'code' | 'type'> |
  { type: string, key?: never, code?: never }

export default (event: KeyEvent, key: string, type?: string): boolean => {
  if (!('key' in event) || typeof event.code !== 'string') return false
  return (!type || event.type === type) && event.code.toLowerCase() === key.toLowerCase()
}
