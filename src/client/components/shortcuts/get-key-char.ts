const mapping: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  NumpadDivide: '/',
  NumpadMultiply: '*',
  NumpadSubtract: '-',
  Numpad7: 'N7',
  Numpad8: 'N8',
  Numpad9: 'N9',
  NumpadAdd: '+',
  Numpad4: 'N4',
  Numpad5: 'N5',
  Numpad6: 'N6',
  Numpad1: 'N1',
  Numpad2: 'N2',
  Numpad3: 'N3',
  NumpadEnter: 'Enter',
  Numpad0: 'N0',
  NumpadDecimal: '.',
  IntlBackslash: '\\',
  ArrowLeft: '←',
  ArrowUp: '↑',
  ArrowRight: '→',
  ArrowDown: '↓',
  Semicolon: ';',
  Quote: '\'',
  Comma: ',',
  Period: '.',
  Slash: '/',
  mouseWheelUp: '▲',
  mouseWheelDown: '▼'
}

export function getKeyCharacter (code = '') {
  if (code.startsWith('Key') && code.length === 4) {
    return code[3].toLowerCase()
  } else if (code.startsWith('Digit') && code.length === 6) {
    return code[5]
  } else {
    return mapping[code] || code
  }
}

// Shortcut strings are compared with the text produced by the keyboard handler.
const keyNames = new Map<string, string>()
for (const [code, character] of Object.entries(mapping)) {
  keyNames.set(code.toLowerCase(), character.toLowerCase())
  keyNames.set(character.toLowerCase(), character.toLowerCase())
}
// Named KeyboardEvent.code values that getKeyCharacter passes through unchanged.
// https://www.w3.org/TR/uievents-code/#code-value-tables
for (const key of ['backspace', 'tab', 'enter', 'escape', 'space', 'insert', 'delete',
  'home', 'end', 'pageup', 'pagedown', 'capslock', 'numlock', 'scrolllock', 'pause',
  'printscreen', 'contextmenu', 'intlro', 'intlyen', 'convert', 'nonconvert', 'kanamode',
  'lang1', 'lang2', 'lang3', 'lang4', 'lang5', 'numpadequal', 'numpadcomma',
  'numpadparenleft', 'numpadparenright', 'numpadbackspace', 'numpadclear', 'numpadclearentry',
  'numpadhash', 'numpadstar', 'numpadmemoryadd', 'numpadmemoryclear', 'numpadmemoryrecall',
  'numpadmemorystore', 'numpadmemorysubtract', 'help', 'fn', 'fnlock',
  'browserback', 'browserfavorites', 'browserforward', 'browserhome', 'browserrefresh',
  'browsersearch', 'browserstop', 'eject', 'launchapp1', 'launchapp2', 'launchmail',
  'mediaplaypause', 'mediaselect', 'mediastop', 'mediatracknext', 'mediatrackprevious',
  'power', 'sleep', 'wakeup', 'audiovolumedown', 'audiovolumemute', 'audiovolumeup',
  'hyper', 'super', 'turbo', 'abort', 'resume', 'suspend', 'again', 'copy', 'cut',
  'find', 'open', 'paste', 'props', 'select', 'undo', 'hiragana', 'katakana']) {
  keyNames.set(key, key)
}
const modifiers = ['ctrl', 'meta', 'shift', 'alt']

export function normalizeShortcut (input: string) {
  if (input === '') return ''
  const match = /^((?:(?:ctrl|meta|shift|alt)\+)+)([^+]+|\+)$/i.exec(input.trim())
  if (!match) return
  const pressed = match[1].toLowerCase().slice(0, -1).split('+')
  if (new Set(pressed).size !== pressed.length) return
  const key = match[2].toLowerCase()
  let character = keyNames.get(key)
  if (/^(?:[a-z0-9]|f(?:[1-9]|1[0-9]|2[0-4]))$/.test(key)) character = key
  if (/^key[a-z]$|^digit[0-9]$/.test(key)) character = key.slice(-1)
  if (!character) return
  return [...modifiers.filter(m => pressed.includes(m)), character].join('+')
}
