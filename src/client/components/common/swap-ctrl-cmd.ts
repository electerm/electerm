// Command and Windows/Super share a physical key. Preserve the side on
// both press and release, including the older OSLeft/OSRight DOM codes.
const swapped = new Map([
  ['MetaLeft', 'ControlLeft'], ['MetaRight', 'ControlRight'],
  ['OSLeft', 'ControlLeft'], ['OSRight', 'ControlRight'],
  ['ControlLeft', 'MetaLeft'], ['ControlRight', 'MetaRight']
])

export function swapCtrlCmdCode (code: string) {
  return swapped.get(code) || code
}
