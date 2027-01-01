export function backspaceSequence (mode?: string, shiftKey = false) {
  const sendBS = mode === '^H'
  return sendBS !== shiftKey ? '\x08' : '\x7f'
}

export function shiftEnterSequence (mode?: string) {
  const text = mode || '\\n'
  let result = ''
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) {
      const next = text[i + 1]
      if (next === 'n') {
        result += '\n'
      } else if (next === 't') {
        result += '\t'
      } else if (next === 'r') {
        result += '\r'
      } else if (next === '\\') {
        result += '\\'
      } else {
        result += '\\' + next
      }
      i++
    } else {
      result += text[i]
    }
  }
  return result
}
