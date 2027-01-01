/**
 * check if shift key is pressed
 */

export default (e: Pick<globalThis.KeyboardEvent, 'shiftKey'> | Pick<Event, 'type'>) => {
  return 'shiftKey' in e ? e.shiftKey : false
}
