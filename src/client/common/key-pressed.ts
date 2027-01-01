/**
 * check if given key is pressed
 */

type KeyEvent = Pick<globalThis.KeyboardEvent, 'key' | 'code' | 'type'> | Pick<Event, 'type'>

export default (e: KeyEvent, key: string, type?: string) => {
  const keyPressed = 'key' in e
    ? e.code.toLowerCase() === key.toLowerCase()
    : false
  const typeMatch = type
    ? e.type === type
    : true
  return typeMatch && keyPressed
}
