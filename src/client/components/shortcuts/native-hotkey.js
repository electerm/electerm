import { isMacJs } from '../../common/platform.js'
import { normalizeShortcut } from './get-key-char.js'

const nativeKeys = {
  '←': 'Left',
  '↑': 'Up',
  '→': 'Right',
  '↓': 'Down',
  '+': 'numadd',
  '*': 'nummult',
  enter: 'Return'
}

export function toAccelerator (shortcut, mac = isMacJs) {
  if (!shortcut) return ''
  const [, prefix, key] = /^((?:[^+]+\+)+)([^+]+|\+)$/.exec(shortcut)
  const modifiers = { ctrl: 'Control', meta: mac ? 'Command' : 'Super', alt: 'Alt', shift: 'Shift' }
  const parts = prefix.slice(0, -1).split('+').map(part => modifiers[part])
  const nativeKey = /^n\d$/.test(key) ? 'num' + key[1] : nativeKeys[key] || key.toUpperCase()
  return [...parts, nativeKey].join('+')
}

export function fromAccelerator (accelerator, mac = isMacJs) {
  if (typeof accelerator !== 'string' || !accelerator) return ''
  const aliases = {
    control: 'ctrl',
    command: 'meta',
    cmd: 'meta',
    super: 'meta',
    option: 'alt',
    commandorcontrol: mac ? 'meta' : 'ctrl',
    cmdorctrl: mac ? 'meta' : 'ctrl',
    left: '←',
    up: '↑',
    right: '→',
    down: '↓',
    return: 'enter',
    esc: 'escape',
    numadd: '+',
    nummult: '*',
    numdiv: '/',
    numsub: '-',
    numdec: '.'
  }
  const parts = accelerator.toLowerCase().split('+').map(part => part.trim())
  const modifiers = new Set()
  let key = ''
  for (const part of parts) {
    const value = aliases[part] || part
    if (['ctrl', 'meta', 'shift', 'alt'].includes(value)) modifiers.add(value)
    else key = /^num\d$/.test(value) ? 'n' + value[3] : value
  }
  // Electron also accepts shifted punctuation written as a single key.
  const shifted = '~!@#$%^&*()_+{}|:"<>?'
  const unshifted = "`1234567890-=[]\\;',./"
  const symbol = key === 'plus' ? '+' : key
  const index = symbol.length === 1 ? shifted.indexOf(symbol) : -1
  if (key && index >= 0 && !parts.includes('numadd') && !parts.includes('nummult')) {
    modifiers.add('shift')
    key = unshifted[index]
  }
  const shortcut = [...modifiers, key].join('+')
  return normalizeShortcut(shortcut) || shortcut
}
