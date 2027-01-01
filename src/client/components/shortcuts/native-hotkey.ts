import { isMacJs } from '../../common/platform.ts'
import { getKeyCharacter, normalizeShortcut } from './get-key-char.ts'

export type KeyLayout = Awaited<ReturnType<typeof readNativeKeyLayout>>

interface Options {
  mac?: boolean
  layout?: KeyLayout
}

const nativeKeys: Record<string, string> = {
  '←': 'Left',
  '↑': 'Up',
  '→': 'Right',
  '↓': 'Down',
  '+': 'numadd',
  '*': 'nummult',
  enter: 'Return'
}

// Renderer shortcuts use physical DOM codes. Electron registers printable
// accelerator keys according to the OS layout, which can change mid-session.
export async function readNativeKeyLayout () {
  if (window.et.isWebApp) return
  try {
    return await navigator.keyboard?.getLayoutMap()
  } catch {
    // Some embedded renderers do not expose the keyboard map.
    return undefined
  }
}

function remapKey (key: string, layout: Options['layout'], toNative: boolean) {
  if (!layout || key.length !== 1) return key
  const printable = "abcdefghijklmnopqrstuvwxyz0123456789`-=[]\\;',./"
  for (const [code, label] of layout) {
    if (code.startsWith('Numpad')) continue
    const physical = getKeyCharacter(code).toLowerCase()
    const logical = label.toLowerCase()
    // Keep named keys, keypad operators and non-ASCII accelerator fallbacks.
    if (physical.length !== 1 || logical.length !== 1 || !printable.includes(logical)) continue
    if (toNative && key === physical) return logical
    if (!toNative && key === logical) return physical
  }
  return key
}

export function toAccelerator (shortcut: string, { mac = isMacJs, layout }: Options = {}) {
  if (!shortcut) return ''
  const match = /^((?:[^+]+\+)+)([^+]+|\+)$/.exec(shortcut)
  if (!match) return
  const [, prefix, physicalKey] = match
  const modifiers: Record<string, string> = { ctrl: 'Control', meta: mac ? 'Command' : 'Super', alt: 'Alt', shift: 'Shift' }
  const parts = prefix.slice(0, -1).split('+').map(part => modifiers[part])
  const key = remapKey(physicalKey, layout, true)
  const nativeKey = /^n\d$/.test(key) ? 'num' + key[1] : nativeKeys[key] || key.toUpperCase()
  const accelerator = [...parts, nativeKey].join('+')
  // A fallback spelling may register a different key on this layout.
  return fromAccelerator(accelerator, { mac, layout }) === shortcut ? accelerator : undefined
}

export function fromAccelerator (accelerator: unknown, { mac = isMacJs, layout }: Options = {}): string {
  if (typeof accelerator !== 'string' || !accelerator) return ''
  const aliases: Record<string, string> = {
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
  const modifiers = new Set<string>()
  let key = ''
  let numpad = false
  for (const part of parts) {
    const value = aliases[part] || part
    if (['ctrl', 'meta', 'shift', 'alt'].includes(value)) modifiers.add(value)
    else {
      numpad = /^num(?:[0-9]|add|sub|mult|dec|div)$/.test(part)
      key = /^num\d$/.test(value) ? 'n' + value[3] : value
    }
  }
  // Electron also accepts shifted punctuation written as a single key.
  const shifted = '~!@#$%^&*()_+{}|:"<>?'
  const unshifted = "`1234567890-=[]\\;',./"
  const symbol = key === 'plus' ? '+' : key
  const index = symbol.length === 1 ? shifted.indexOf(symbol) : -1
  if (index >= 0 && !numpad) {
    modifiers.add('shift')
    key = unshifted[index]
  }
  const physicalKey = numpad ? key : remapKey(key, layout, false)
  const shortcut = [...modifiers, physicalKey].join('+')
  return normalizeShortcut(shortcut) || shortcut
}
