/**
 * shortcut-bar data: the candidate button library, the default selection, and
 * localStorage persistence. Pure data (no React) so it can be shared by the
 * bar (shortcut-bar.tsx) and the edit modal (shortcut-bar-edit.tsx).
 */

import * as ls from '../../common/safe-local-storage.ts'
import { shortcutBarLsKey } from '../../common/constants/storage.ts'

export interface ShortcutButton {
  id: string
  label: string
  data: string
  custom?: boolean
}

interface ComboKey extends ShortcutButton {
  ctrl?: string
}

// build control bytes at runtime — keeps source free of literal control chars
// exported so shortcut-bar.tsx can honor DECCKM for arrow / Home / End keys.
export const ESC = String.fromCharCode(0x1b)
const DEL = String.fromCharCode(0x7f)

// --- candidate library -----------------------------------------------------

const ctrlChars = 'abcdefghijklmnopqrstuvwxyz'.split('')
const ctrlButtons = ctrlChars.map(ch => ({
  id: 'ctrl+' + ch,
  label: 'Ctrl+' + ch.toUpperCase(),
  data: String.fromCharCode(ch.charCodeAt(0) - 96)
}))

const fKeys = [
  ['f1', 'F1', ESC + 'OP'],
  ['f2', 'F2', ESC + 'OQ'],
  ['f3', 'F3', ESC + 'OR'],
  ['f4', 'F4', ESC + 'OS'],
  ['f5', 'F5', ESC + '[15~'],
  ['f6', 'F6', ESC + '[17~'],
  ['f7', 'F7', ESC + '[18~'],
  ['f8', 'F8', ESC + '[19~'],
  ['f9', 'F9', ESC + '[20~'],
  ['f10', 'F10', ESC + '[21~'],
  ['f11', 'F11', ESC + '[23~'],
  ['f12', 'F12', ESC + '[24~']
].map(([id, label, data]) => ({ id, label, data }))

const navButtons = [
  { id: 'esc', label: 'Esc', data: ESC },
  { id: 'tab', label: 'Tab', data: '\t' },
  { id: 'enter', label: 'Enter', data: '\r' },
  { id: 'space', label: 'Space', data: ' ' },
  { id: 'backspace', label: 'Bksp', data: DEL },
  { id: 'arrow-up', label: '↑', data: ESC + '[A' },
  { id: 'arrow-down', label: '↓', data: ESC + '[B' },
  { id: 'arrow-right', label: '→', data: ESC + '[C' },
  { id: 'arrow-left', label: '←', data: ESC + '[D' },
  { id: 'home', label: 'Home', data: ESC + '[H' },
  { id: 'end', label: 'End', data: ESC + '[F' },
  { id: 'pageup', label: 'PgUp', data: ESC + '[5~' },
  { id: 'pagedown', label: 'PgDn', data: ESC + '[6~' },
  { id: 'insert', label: 'Ins', data: ESC + '[2~' },
  { id: 'delete', label: 'Del', data: ESC + '[3~' }
]

const punctChars = ':;/~|\\`\'".,(){}[]<>=+-_*&^%$#@!?'
const punctButtons = punctChars.split('').map(ch => ({
  id: 'char-' + ch.charCodeAt(0),
  label: ch,
  data: ch
}))

// --- custom combo builder data ---------------------------------------------
// Bare keys + modifiers for the edit modal's custom combo builder
// (shortcut-bar-edit.tsx). Unlike `candidates`, keyOptions holds raw keys
// (letters, digits, nav, f-keys, punctuation) with no pre-applied modifier —
// the modal composes Ctrl/Alt/Shift/Meta onto them, so the user can build
// combos like Ctrl+Shift+C or Alt+Up without typing escape sequences.

// letters carry a precomputed control byte so Ctrl+letter maps to the right
// control byte (charCode - 96) without recomputing at click time.
const letterKeys = 'abcdefghijklmnopqrstuvwxyz'.split('').map(ch => ({
  id: 'key-' + ch,
  label: ch.toUpperCase(),
  data: ch,
  ctrl: String.fromCharCode(ch.charCodeAt(0) - 96)
}))

const digitKeys = '0123456789'.split('').map(ch => ({
  id: 'key-' + ch,
  label: ch,
  data: ch
}))

// bare keys (no Ctrl pre-applied) for the combo builder
const keyOptions: ComboKey[] = [
  ...navButtons,
  ...letterKeys,
  ...digitKeys,
  ...fKeys,
  ...punctButtons
]

// modifier picklist for the two optional modifier slots in the builder
const modifierOptions = [
  { id: 'ctrl', label: 'Ctrl' },
  { id: 'alt', label: 'Alt' },
  { id: 'shift', label: 'Shift' },
  { id: 'meta', label: 'Meta' }
] as const

export type Modifier = typeof modifierOptions[number]['id']
const MODIFIER_IDS = new Set<string>(modifierOptions.map(m => m.id))

// the builder's second slot accepts either a modifier (Ctrl/Alt/Shift/Meta)
// or a bare key, so we need to tell them apart.
function isModifier (id: string): id is Modifier {
  return MODIFIER_IDS.has(id)
}

// compose the bytes to send for a (mods, key) combo.
// Ctrl+letter -> the control byte; Alt -> ESC prefix; Shift+letter -> uppercase
function applyMods (mods: readonly Modifier[], key: ComboKey) {
  const ctrl = mods.includes('ctrl')
  const alt = mods.includes('alt')
  const shift = mods.includes('shift')
  let data = key.data
  if (ctrl && key.ctrl) {
    data = key.ctrl
  } else if (shift && /^[a-z]$/.test(data)) {
    data = data.toUpperCase()
  }
  if (alt) {
    data = ESC + data
  }
  return data
}

// `prefix` is an optional first key typed BEFORE `key` — that's how you build
// two-step combos such as tmux's Ctrl+A then D: the modifiers apply to the
// prefix only, the trailing key is sent plain.
//   mods [ctrl], prefix A, key D -> Ctrl+A then D
//   mods [ctrl, shift], key D    -> Ctrl+Shift+D
function buildComboData (mods: readonly Modifier[], key: ComboKey, prefix?: ComboKey) {
  if (prefix) {
    return applyMods(mods, prefix) + key.data
  }
  return applyMods(mods, key)
}

// human-readable label, e.g.
//   mods ['ctrl','shift'] + key A        -> "Ctrl+Shift+A"
//   mods ['ctrl'] + prefix A + key D     -> "Ctrl+A D"
function buildComboLabel (mods: readonly Modifier[], key: ComboKey, prefix?: ComboKey) {
  const byId = new Map(modifierOptions.map(m => [m.id, m.label]))
  const head = mods.map(m => byId.get(m) || m)
  return prefix
    ? [...head, prefix.label].join('+') + ' ' + key.label
    : [...head, key.label].join('+')
}

// full library, de-duplicated by id
const candidates: ShortcutButton[] = []
const seenIds = new Set<string>()
;[...navButtons, ...ctrlButtons, ...fKeys, ...punctButtons].forEach(b => {
  if (!seenIds.has(b.id)) {
    seenIds.add(b.id)
    candidates.push(b)
  }
})

// ids selected by default — mirrors the keys requested in the feature spec
const DEFAULT_ACTIVE_IDS = [
  'esc',
  'tab',
  'ctrl+c',
  'ctrl+v',
  'ctrl+z',
  'ctrl+y',
  'ctrl+a',
  'ctrl+x',
  'ctrl+s',
  'ctrl+f',
  'ctrl+r',
  'ctrl+g',
  'ctrl+h',
  'ctrl+n',
  'ctrl+p',
  'ctrl+l',
  'enter',
  'char-58',
  'arrow-up',
  'arrow-down',
  'arrow-left',
  'arrow-right',
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'f8',
  'f9',
  'f10',
  'f11',
  'f12'
]

export function defaultActive () {
  const byId = new Map(candidates.map(c => [c.id, c]))
  return DEFAULT_ACTIVE_IDS
    .map(id => byId.get(id))
    .filter(b => b !== undefined)
    .map(b => ({ ...b }))
}

function isShortcutButton (value: unknown): value is ShortcutButton {
  return !!value && typeof value === 'object' &&
    'id' in value && typeof value.id === 'string' &&
    'label' in value && typeof value.label === 'string' &&
    'data' in value && typeof value.data === 'string' &&
    (!('custom' in value) || typeof value.custom === 'boolean')
}

export function loadActive (): ShortcutButton[] {
  const saved = ls.getItemJSON(shortcutBarLsKey, null)
  if (Array.isArray(saved) && saved.length && saved.every(isShortcutButton)) {
    return saved
  }
  return defaultActive()
}

export function saveActive (arr: readonly ShortcutButton[]) {
  ls.setItemJSON(shortcutBarLsKey, arr)
}

export {
  candidates,
  keyOptions,
  modifierOptions,
  isModifier,
  buildComboData,
  buildComboLabel
}
