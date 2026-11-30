export function backspaceSequence (mode, shiftKey = false) {
  const sendBS = mode === '^H'
  return sendBS !== shiftKey ? '\x08' : '\x7f'
}
