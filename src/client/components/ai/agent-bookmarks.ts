import { bookmarkSchemas } from '../../common/bookmark-schemas'
import { commonDataBits, commonStopBits, settingMap } from '../../common/constants'
import { runInAction } from 'manate'
import { parseWebBookmarkUrl, webBookmarkUrlPattern } from '../../common/web-bookmark-url'
import { credentialMask } from './agent-redaction'
import { stepProperties } from './agent-creators'
import { keyOptions, keySequence } from '../terminal/automation/key-sequences'
import { isShortcutTaken } from '../shortcuts/shortcut-utils'
import { shortcutAlternatives } from '../shortcuts/terminal-key-combo'
import { normalizeShortcut } from '../shortcuts/get-key-char'
import { readNativeKeyLayout, type KeyLayout } from '../shortcuts/native-hotkey'
import wsFetch from '../../common/fetch-from-server'
import { normalizeIcon } from '../../common/icon-value'
import { isEqual } from 'lodash-es'
import { getBookmarkType } from '../../common/bookmark-export-filter'
import { z } from '../../common/zod'
import { validateBookmarkData } from '../bookmark-form/fix-bookmark-default'
import encodes, { serialEncodes, serialEncoding, supportsTerminalEncoding, terminalEncodings } from '../bookmark-form/common/encodes'
import { parseTelnetPrompt } from '../../common/telnet-prompt.mts'
import uid from '../../common/uid'
import type { AlgorithmChoices } from '../bookmark-form/common/ssh-algorithms'
import type { BookmarkId, QuickCommand, StoredBookmarkGroup } from '../../store/init-state'
import type { BookmarkDefaults, BookmarkHop } from '../../types/bookmark-form'

type Protocol = keyof typeof bookmarkSchemas
type EditInput = { id?: unknown, groupId?: unknown, updates?: unknown }
type DeletionFilter = { groupId?: BookmarkId, type?: Protocol, ids?: BookmarkId[] }

// The edit schema adds constraints to the JSON generated from the bookmark form.
type Field = {
  description?: string
  pattern?: string
  enum?: readonly unknown[]
  examples?: string[]
  minLength?: number
  maxLength?: number
} & (
  | { type: 'string' | 'boolean' }
  | { type: 'integer' | 'number', minimum?: number, maximum?: number }
  | { type: 'array', items: Field, minItems?: number }
  | { type?: never, anyOf: readonly Field[] }
  | {
      type: 'object'
      properties: Record<string, Field>
      minProperties?: number
      additionalProperties?: boolean
      required?: readonly string[]
      anyOf?: readonly { required: readonly string[] }[]
    }
)

type ProtocolFields = typeof bookmarkSchemas
type EditableKey = { [K in Protocol]: keyof ProtocolFields[K] }[Protocol]
type BookmarkPatch = Pick<BookmarkDefaults, Exclude<EditableKey, 'displayRaw' | 'connectionHoppings'>> & {
  connectionHoppings?: (BookmarkHop & { host: string, port?: number })[]
  baudRate?: number
  port?: number
  proxy?: string
  hasHopping?: boolean
}

export const bookmarkEditFieldsTool = {
  type: 'function',
  function: {
    name: 'get_bookmark_edit_schema',
    description: 'Get the available edit fields, value types and constraints for a bookmark connection type.',
    parameters: {
      type: 'object',
      properties: { type: { type: 'string', enum: Object.keys(bookmarkSchemas) } },
      required: ['type'],
      additionalProperties: false
    }
  }
} as const

export const editBookmarkTool = {
  type: 'function',
  function: {
    name: 'edit_bookmark',
    strict: false,
    description: 'Edit an existing saved bookmark by ID. Use get_bookmark_edit_schema for its connection type. Pass only the fields to change. For example, updates: {"enableSftp":false} disables SFTP on an SSH bookmark. Arrays replace the entire saved list, including any stored credentials in replaced hops.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Existing bookmark ID from list_bookmarks.' },
        groupId: { type: 'string', description: 'For folder-scoped edits, pass the direct parent folder ID from list_bookmark_groups. Membership is checked again before saving.' },
        updates: { type: 'object', minProperties: 1, additionalProperties: true }
      },
      required: ['id', 'updates'],
      additionalProperties: false
    }
  }
} as const

// Older imports can retain numeric identifiers until the next reload.
const bookmarkId = { anyOf: [{ type: 'string', pattern: '\\S' }, { type: 'number' }] } as const

export const deleteBookmarksTool = {
  type: 'function',
  function: {
    name: 'delete_bookmarks',
    strict: false,
    description: 'Delete saved bookmarks matching all supplied filters after user confirmation. Provide at least one filter. Categories and their subcategories are preserved. Returns the number deleted.',
    parameters: {
      type: 'object',
      minProperties: 1,
      properties: {
        groupId: { ...bookmarkId, description: 'Direct members only. Use "default" for the default category or an exact ID from list_bookmark_groups.' },
        type: { type: 'string', enum: Object.keys(bookmarkSchemas), description: 'Connection type, e.g. "rdp" across all categories unless groupId is provided.' },
        ids: { type: 'array', minItems: 1, items: bookmarkId, description: 'Restrict deletion to these IDs from list_bookmarks.' }
      },
      additionalProperties: false
    }
  }
} as const

const port = { type: 'integer', minimum: 1, maximum: 65535 }
const algorithmFields = ['kex', 'serverHostKey', 'cipher', 'hmac', 'compress'] as const
const level = { type: 'integer', minimum: 0, maximum: 9 }
const string = { type: 'string' } as const
const bookmarkCommand = {
  type: 'object',
  additionalProperties: false,
  anyOf: [{ required: ['command'] }, { required: ['commands'] }],
  properties: {
    id: string,
    name: { type: 'string', maxLength: 60, description: 'Name for a new or edited command. Existing unnamed commands can be kept.' },
    labels: { type: 'array', items: string },
    shortcut: string,
    inputOnly: { type: 'boolean' },
    command: { type: 'string', minLength: 1, description: 'Legacy single command' },
    commands: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...stepProperties,
          id: string,
          type: { type: 'string', enum: ['command', 'key', 'wait', 'prompt'] },
          key: { type: 'string', description: 'Terminal key name, such as ' + keyOptions.join(', ') + '. Names are case-insensitive.' },
          repeat: { type: 'integer', minimum: 1, maximum: 100 },
          text: string,
          hidden: { type: 'boolean' },
          timeout: { type: 'number', minimum: 0, maximum: 86400 }
        }
      }
    }
  }
} as const

function isRecord (value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function loadBookmarkEditOptions ({ type, updates: input }: EditInput & { type?: unknown }) {
  const updates = isRecord(input) ? input : undefined
  const needsAlgorithms = type === 'ssh' || algorithmFields.some(key => Array.isArray(updates?.[key]) && updates[key].length)
  const needsLayout = Array.isArray(updates?.quickCommands) && updates.quickCommands.some(cmd => isRecord(cmd) && cmd.shortcut)
  let labels
  if (type === 'ssh') labels = terminalEncodings
  else if (type === 'serial') labels = serialEncodes
  else if (type === 'ftp') labels = encodes
  else if (typeof updates?.encode === 'string' && updates.encode) labels = [updates.encode]
  const [choices, layout, serverEncodings] = await Promise.all([
    needsAlgorithms ? wsFetch<AlgorithmChoices>({ action: 'ssh-algorithms' }) : undefined,
    needsLayout ? readNativeKeyLayout() : undefined,
    labels ? wsFetch<string[]>({ action: 'supported-encodings', labels }) : undefined
  ])
  if (needsAlgorithms && !choices?.supported) throw new Error('Cannot read the supported SSH algorithms')
  return { algorithms: choices?.supported, layout, serverEncodings }
}

export type BookmarkEditOptions = Awaited<ReturnType<typeof loadBookmarkEditOptions>>

function isProtocol (type: unknown): type is Protocol {
  return typeof type === 'string' && Object.hasOwn(bookmarkSchemas, type)
}

function objectItems (field: Field) {
  if (field.type !== 'array' || field.items.type !== 'object') throw new Error('Expected an array of objects')
  return field.items.properties
}

export function getBookmarkEditSchema ({ type }: { type?: unknown }, { algorithms, serverEncodings }: BookmarkEditOptions) {
  if (!isProtocol(type)) throw new Error('Unsupported bookmark type')
  const properties: Record<string, Field> = z.toJSONSchema(z.object(bookmarkSchemas[type])).properties
  delete properties.displayRaw // stripped by the MCP edit handler
  for (const field of Object.values(properties)) {
    if (field.type === 'array' && field.items.type === 'object') field.items.additionalProperties = false
  }
  for (const key of ['host', 'path']) {
    if (properties[key]) properties[key].pattern = '\\S'
  }
  if (properties.port) Object.assign(properties.port, port)
  if (properties.encode && serverEncodings) properties.encode.examples = serverEncodings
  if (type === 'web') {
    properties.url.pattern = webBookmarkUrlPattern.source
    properties.url.description = 'An absolute HTTP(S) URL. A masked password from list_bookmarks is preserved only for the same origin and username.'
  }
  if (type === 'serial') {
    properties.dataBits.enum = commonDataBits
    properties.stopBits.enum = commonStopBits
    Object.assign(properties.baudRate, { type: 'integer', minimum: 1 })
    Object.assign(properties.closeSequenceDelay, { type: 'integer', minimum: 0, maximum: 10000 })
  }
  if (type === 'vnc') {
    Object.assign(properties.qualityLevel, level)
    Object.assign(properties.compressionLevel, level)
  }
  if (type === 'ssh') {
    if (algorithms) {
      for (const key of algorithmFields) {
        const field = properties[key]
        if (field.type === 'array') field.items.enum = algorithms[key]
      }
    }
    properties.envLang.maxLength = 130
    properties.term.pattern = '\\S'
    if (properties.quickCommands.type === 'array') properties.quickCommands.items = bookmarkCommand
    const hop = objectItems(properties.connectionHoppings)
    hop.host.pattern = '\\S'
    Object.assign(hop.port, port, { default: 22 })
    properties.sshTunnels.description = 'SSH tunnels. For dynamicForward supply the local port, for remoteDynamicForward the remote port, and for other forwards both ports.'
    const tunnel = objectItems(properties.sshTunnels)
    for (const key of ['sshTunnelLocalHost', 'sshTunnelRemoteHost']) {
      tunnel[key].pattern = '^\\S+$'
      tunnel[key].description += '. Omit to use the loopback address.'
    }
    Object.assign(tunnel.sshTunnelRemotePort, port)
    Object.assign(tunnel.sshTunnelLocalPort, port)
  }
  return { type: 'object', properties, minProperties: 1, additionalProperties: false } as const
}

function matchesField (value: unknown, schema: Field): boolean {
  if (!schema.type && schema.anyOf) return schema.anyOf.some(option => matchesField(value, option))
  if (schema.enum && !schema.enum.includes(value)) return false
  if (schema.type === 'array') {
    return Array.isArray(value) && value.length >= (schema.minItems || 0) && value.every(item => matchesField(item, schema.items))
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return typeof value === 'number' && Number.isFinite(value) && (schema.type !== 'integer' || Number.isSafeInteger(value)) &&
      value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity)
  }
  if (schema.type === 'string' && (typeof value !== 'string' ||
    value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity))) return false
  if (schema.pattern && (typeof value !== 'string' || !new RegExp(schema.pattern).test(value))) return false
  if (schema.type === 'object') {
    return isRecord(value) &&
      Object.keys(value).length >= (schema.minProperties || 0) &&
      (schema.required || []).every(key => Object.hasOwn(value, key)) &&
      (!schema.anyOf || schema.anyOf.some(option => option.required.every(key => Object.hasOwn(value, key)))) &&
      Object.entries(value).every(([key, v]) =>
        Object.hasOwn(schema.properties, key) && matchesField(v, schema.properties[key]))
  }
  const valueType = typeof value
  return valueType === schema.type
}

function isDeletionFilter (args: unknown): args is DeletionFilter {
  return matchesField(args, deleteBookmarksTool.function.parameters)
}

function findGroup (id: unknown) {
  return window.store.bookmarkGroups.find((g): g is StoredBookmarkGroup => typeof g !== 'string' && g.id === id)
}

export function getBookmarkDeletion (args: unknown) {
  if (!isDeletionFilter(args)) {
    throw new Error('Specify a valid bookmark groupId, type or non-empty list of ids')
  }
  const { store } = window
  const { groupId, type, ids } = args
  const group = groupId === undefined ? undefined : findGroup(groupId)
  if (groupId !== undefined && !group) throw new Error('Bookmark category not found')
  const members = group && new Set(group.bookmarkIds)
  const selected = ids && new Set(ids)
  const bookmarks = store.bookmarks.filter(b =>
    (!members || members.has(b.id)) &&
    (!selected || selected.has(b.id)) &&
    (!type || getBookmarkType(b) === type)
  )
  // delItems removes every row with a matching ID, including duplicates.
  const matched = new Set<BookmarkId>()
  for (const { id, _id, ...fields } of bookmarks) {
    if (!id || !matchesField(id, bookmarkId) || (_id && _id !== id)) {
      throw new Error('Invalid or inconsistent bookmark ID')
    }
    if (!Object.keys(fields).length || Object.hasOwn(fields, '_encdata')) {
      throw new Error('Cannot delete an unreadable bookmark')
    }
    matched.add(id)
  }
  if (matched.size !== bookmarks.length || store.bookmarks.filter(b => matched.has(b.id)).length !== matched.size) {
    throw new Error('Cannot delete bookmarks with duplicate IDs')
  }
  return { groupTitle: group?.title, bookmarks }
}

export type BookmarkDeletion = ReturnType<typeof getBookmarkDeletion>

export function deleteBookmarks (args: unknown, reviewed: BookmarkDeletion) {
  const { store } = window
  if (!isEqual(reviewed, getBookmarkDeletion(args))) {
    throw new Error('The matching bookmarks changed during approval. Review them before retrying.')
  }
  const ids = reviewed.bookmarks.map(b => b.id)
  runInAction(() => store.delItems(ids, settingMap.bookmarks))
  return { deleted: ids.length }
}

function validateCommandShortcuts (commands: QuickCommand[], previous: QuickCommand[], layout: KeyLayout) {
  const existing = new Set(previous.flatMap(command => shortcutAlternatives(command.shortcut)))
  const assigned = new Set<string>()
  for (const command of commands) {
    for (const combo of shortcutAlternatives(command.shortcut)) {
      if (assigned.has(combo)) throw new Error('Duplicate quick command shortcut')
      assigned.add(combo)
      if (existing.has(combo)) continue
      if (!normalizeShortcut(combo)) throw new Error('Unknown quick command shortcut')
      if (isShortcutTaken(combo, layout)) throw new Error(window.translate('shortcutAlreadyExists'))
    }
  }
}

function checkPatch (updates: unknown, properties: Record<string, Field>): asserts updates is BookmarkPatch {
  if (!isRecord(updates) || !Object.keys(updates).length) {
    throw new Error('Expected a non-empty bookmark patch')
  }
  for (const [key, value] of Object.entries(updates)) {
    if (!Object.hasOwn(properties, key)) throw new Error(`Unknown editable field: ${key}`)
    if (!matchesField(value, properties[key])) throw new Error(`Invalid value for ${key}`)
  }
}

export function validateBookmarkEdit ({ id, groupId, updates }: EditInput, options: BookmarkEditOptions): BookmarkPatch {
  const bookmark = window.store.bookmarks.find(b => b.id === id)
  if (!bookmark) throw new Error('Bookmark not found')
  if (groupId !== undefined && !findGroup(groupId)?.bookmarkIds?.includes(bookmark.id)) {
    throw new Error('Bookmark is outside the requested folder')
  }
  const type = getBookmarkType(bookmark)
  const { properties } = getBookmarkEditSchema({ type }, options)
  checkPatch(updates, properties)
  for (const tunnel of updates.sshTunnels || []) {
    if (tunnel.sshTunnel !== 'dynamicForward' && !tunnel.sshTunnelRemotePort) throw new Error('Missing remote tunnel port')
    if (tunnel.sshTunnel !== 'remoteDynamicForward' && !tunnel.sshTunnelLocalPort) throw new Error('Missing local tunnel port')
  }
  const next = { ...bookmark, ...updates, type }
  if (updates.encode && !options.serverEncodings?.includes(updates.encode)) {
    throw new Error('Unsupported encoding on the connection backend')
  }
  if (type === 'serial' && updates.encode && !serialEncoding(updates.encode, null)) {
    throw new Error('Unsupported serial encoding')
  }
  if (type === 'telnet') {
    for (const key of ['loginPrompt', 'passwordPrompt'] as const) {
      if (Object.hasOwn(updates, key) && updates[key] !== undefined) {
        try {
          parseTelnetPrompt(updates[key])
        } catch {
          throw new Error('Invalid Telnet prompt expression: ' + key)
        }
      }
    }
  }
  if (type === 'ssh' && Object.hasOwn(updates, 'encode') && !supportsTerminalEncoding(updates.encode)) {
    throw new Error('Unsupported terminal encoding')
  }
  if (updates.icon && !normalizeIcon(updates.icon)) throw new Error('Invalid bookmark icon')
  if (updates.quickCommands) validateCommandShortcuts(updates.quickCommands, bookmark.quickCommands || [], options.layout)
  for (const command of updates.quickCommands || []) {
    if (!command.name?.trim() && !bookmark.quickCommands?.some(saved => isEqual(saved, command))) {
      throw new Error('A new or edited quick command needs a name')
    }
    for (const step of command.commands || []) {
      const stepType = step.type || 'command'
      if ((stepType === 'command' && !step.command) || (stepType === 'wait' && !step.text?.trim())) {
        throw new Error('Missing quick command step content')
      }
      if (stepType === 'key' && !keySequence(step.key || '')) throw new Error('Unknown quick command key')
    }
  }
  const { errors } = validateBookmarkData(next)
  if (errors.length) throw new Error(errors.join(', '))
  if (type === 'ssh' && next.enableSsh === false && next.enableSftp === false) {
    throw new Error('SSH or SFTP must remain enabled')
  }
  if (type === 'web' && Object.hasOwn(updates, 'url')) {
    const url = parseWebBookmarkUrl(updates.url || '')
    if (!url) throw new Error('Invalid HTTP(S) bookmark URL')
    if (url.password.toUpperCase() === encodeURIComponent(credentialMask)) {
      const previous = typeof bookmark.url === 'string' && parseWebBookmarkUrl(bookmark.url)
      if (!previous || !previous.password || previous.origin !== url.origin || previous.username !== url.username) {
        throw new Error('Cannot reuse a masked password for a different origin or username')
      }
      url.password = previous.password
      return { ...updates, url: url.href }
    }
  }
  return { ...updates }
}

export function editBookmark (args: EditInput, options: BookmarkEditOptions) {
  // Re-read the bookmark after approval, since it may have changed in the meantime.
  if (typeof args.id !== 'string' && typeof args.id !== 'number') throw new Error('Bookmark not found')
  const updates = validateBookmarkEdit(args, options)
  if (updates.host) updates.host = updates.host.trim()
  // Both form editors use row IDs for editing, reordering and removal.
  if (updates.connectionHoppings) {
    updates.hasHopping = updates.connectionHoppings.length > 0
    updates.connectionHoppings = updates.connectionHoppings.map(hop => ({ port: 22, ...hop, host: hop.host.trim(), id: uid() }))
  }
  if (updates.sshTunnels) updates.sshTunnels = updates.sshTunnels.map(row => ({ ...row, id: uid() }))
  const { success } = window.store.mcpEditBookmark({ id: args.id, updates })
  return { id: args.id, success }
}
