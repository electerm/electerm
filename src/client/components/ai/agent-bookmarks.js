import { bookmarkSchemas } from '../../common/bookmark-schemas'
import { findOne } from '../../common/db'
import { commonDataBits, commonStopBits } from '../../common/constants'
import { parseWebBookmarkUrl, webBookmarkUrlPattern } from '../../common/web-bookmark-url'
import { credentialMask } from './agent-redaction'
import { stepProperties } from './agent-creators'
import { keyOptions, keySequence } from '../terminal/automation/key-sequences'
import { isShortcutTaken } from '../shortcuts/shortcut-utils'
import { shortcutAlternatives } from '../shortcuts/terminal-key-combo'
import { normalizeShortcut } from '../shortcuts/get-key-char'
import { readNativeKeyLayout } from '../shortcuts/native-hotkey'
import wsFetch from '../../common/fetch-from-server'
import { normalizeIcon } from '../../common/icon-value'
import { isEqual } from 'lodash-es'
import { getBookmarkType } from '../../common/bookmark-export-filter'
import { z } from '../../common/zod'
import { validateBookmarkData } from '../bookmark-form/fix-bookmark-default'
import encodes, { serialEncodes, serialEncoding, supportsTerminalEncoding, terminalEncodings } from '../bookmark-form/common/encodes'
import { parseTelnetPrompt } from '../../common/telnet-prompt.mjs'
import uid from '../../common/uid'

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
}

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
}

// Older imports can retain numeric identifiers until the next reload.
const bookmarkId = { anyOf: [{ type: 'string', pattern: '\\S' }, { type: 'number' }] }

export const deleteBookmarksTool = {
  type: 'function',
  function: {
    name: 'delete_bookmarks',
    strict: false,
    description: 'Permanently delete saved bookmarks matching ALL supplied filters. Provide at least one filter. Categories and their subcategories are preserved. Returns the number deleted.',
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
}

const port = { type: 'integer', minimum: 1, maximum: 65535 }
const algorithmFields = ['kex', 'serverHostKey', 'cipher', 'hmac', 'compress']
const level = { type: 'integer', minimum: 0, maximum: 9 }
const string = { type: 'string' }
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
}

export async function loadBookmarkEditOptions ({ type, updates }) {
  const needsAlgorithms = type === 'ssh' || algorithmFields.some(key => Array.isArray(updates?.[key]) && updates[key].length)
  const needsLayout = Array.isArray(updates?.quickCommands) && updates.quickCommands.some(cmd => cmd?.shortcut)
  let labels
  if (type === 'ssh') labels = terminalEncodings
  else if (type === 'serial') labels = serialEncodes
  else if (type === 'ftp') labels = encodes
  else if (typeof updates?.encode === 'string' && updates.encode) labels = [updates.encode]
  const [choices, layout, serverEncodings] = await Promise.all([
    needsAlgorithms ? wsFetch({ action: 'ssh-algorithms' }) : undefined,
    needsLayout ? readNativeKeyLayout() : undefined,
    labels ? wsFetch({ action: 'supported-encodings', labels }) : undefined
  ])
  if (needsAlgorithms && !choices?.supported) throw new Error('Cannot read the supported SSH algorithms')
  return { algorithms: choices?.supported, layout, serverEncodings }
}

export function getBookmarkEditSchema ({ type }, { algorithms, serverEncodings }) {
  if (typeof type !== 'string' || !Object.hasOwn(bookmarkSchemas, type)) throw new Error('Unsupported bookmark type')
  const { properties } = z.toJSONSchema(z.object(bookmarkSchemas[type]))
  delete properties.displayRaw // stripped by the MCP edit handler
  for (const field of Object.values(properties)) {
    if (field.items?.type === 'object') field.items.additionalProperties = false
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
      for (const key of algorithmFields) properties[key].items.enum = algorithms[key]
    }
    properties.envLang.maxLength = 130
    properties.term.pattern = '\\S'
    properties.quickCommands.items = bookmarkCommand
    const hop = properties.connectionHoppings.items.properties
    hop.host.pattern = '\\S'
    Object.assign(hop.port, port, { default: 22 })
    properties.sshTunnels.description = 'SSH tunnels. For dynamicForward supply the local port, for remoteDynamicForward the remote port, and for other forwards both ports.'
    const tunnel = properties.sshTunnels.items.properties
    for (const key of ['sshTunnelLocalHost', 'sshTunnelRemoteHost']) {
      tunnel[key].pattern = '^\\S+$'
      tunnel[key].description += '. Omit to use the loopback address.'
    }
    Object.assign(tunnel.sshTunnelRemotePort, port)
    Object.assign(tunnel.sshTunnelLocalPort, port)
  }
  return { type: 'object', properties, minProperties: 1, additionalProperties: false }
}

function matchesField (value, schema) {
  if (!schema.type && schema.anyOf) return schema.anyOf.some(option => matchesField(value, option))
  if (schema.enum && !schema.enum.includes(value)) return false
  if (schema.type === 'array') {
    return Array.isArray(value) && value.length >= (schema.minItems || 0) && value.every(item => matchesField(item, schema.items))
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return Number.isFinite(value) && (schema.type !== 'integer' || Number.isSafeInteger(value)) &&
      value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity)
  }
  if (schema.type === 'string' && (typeof value !== 'string' ||
    value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity))) return false
  if (schema.pattern && (typeof value !== 'string' || !new RegExp(schema.pattern).test(value))) return false
  if (schema.type === 'object') {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length >= (schema.minProperties || 0) &&
      (schema.required || []).every(key => Object.hasOwn(value, key)) &&
      (!schema.anyOf || schema.anyOf.some(option => option.required.every(key => Object.hasOwn(value, key)))) &&
      Object.entries(value).every(([key, v]) =>
        Object.hasOwn(schema.properties, key) && matchesField(v, schema.properties[key]))
  }
  const valueType = typeof value
  return valueType === schema.type
}

export function getBookmarkDeletion (args) {
  if (!matchesField(args, deleteBookmarksTool.function.parameters)) {
    throw new Error('Specify a valid bookmark groupId, type or non-empty list of ids')
  }
  const { store } = window
  const { groupId, type, ids } = args
  const group = groupId === undefined ? undefined : store.bookmarkGroups.find(g => g.id === groupId)
  if (groupId !== undefined && !group) throw new Error('Bookmark category not found')
  const members = group && new Set(group.bookmarkIds)
  const selected = ids && new Set(ids)
  const bookmarks = store.bookmarks.filter(b =>
    (!members || members.has(b.id)) &&
    (!selected || selected.has(b.id)) &&
    (!type || getBookmarkType(b) === type)
  )
  const matched = new Set(bookmarks.map(b => b.id))
  const groups = store.bookmarkGroups.filter(g => g.bookmarkIds?.some(id => matched.has(id)))
  // db.insert prefers _id, while the watcher removes by id. A falsy id
  // means remove ALL rows on NeDB. Never submit an ambiguous record.
  for (const { id, _id } of [...bookmarks, ...groups]) {
    if (!id || !matchesField(id, bookmarkId) || (_id && _id !== id)) {
      throw new Error('Inconsistent bookmark or category ID. Reload before deleting bookmarks.')
    }
  }
  return { groupTitle: group?.title, bookmarks, groups }
}

// Other windows share the database but have independent renderer stores.
// Check every record we will delete or rewrite against the approved snapshot.
export async function verifySavedBookmarkDeletion ({ bookmarks, groups }) {
  async function verify (table, { id, _id, ...fields }) {
    const saved = await findOne(table, id)
    // SQLite stores numeric IDs as text. The lookup already matched the key.
    if (!saved || !isEqual({ ...saved, id }, JSON.parse(JSON.stringify({ ...fields, id })))) {
      throw new Error('Saved bookmarks or categories changed. Reload and review before deleting.')
    }
  }
  await Promise.all([
    ...bookmarks.map(b => verify('bookmarks', b)),
    ...groups.map(g => verify('bookmarkGroups', g))
  ])
}

export function deleteBookmarks (args, reviewed) {
  const { store } = window
  if (!isEqual(reviewed, getBookmarkDeletion(args))) {
    throw new Error('The matching bookmarks changed during approval. Review them before retrying.')
  }
  const ids = new Set(reviewed.bookmarks.map(b => b.id))
  const remaining = store.bookmarks.filter(b => !ids.has(b.id))
  // A duplicate ID in imported data could also remove a bookmark outside the filter.
  if (ids.size !== reviewed.bookmarks.length || remaining.length + ids.size !== store.bookmarks.length) {
    throw new Error('Cannot delete bookmarks with duplicate IDs')
  }
  store.setBookmarks(remaining)
  for (const group of store.bookmarkGroups) {
    if (group.bookmarkIds?.some(id => ids.has(id))) {
      group.bookmarkIds = group.bookmarkIds.filter(id => !ids.has(id))
    }
  }
  return { deleted: ids.size }
}

function validateCommandShortcuts (commands, previous, layout) {
  const existing = new Set(previous.flatMap(command => shortcutAlternatives(command.shortcut)))
  const assigned = new Set()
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

export function validateBookmarkEdit ({ id, groupId, updates }, options) {
  const bookmark = window.store.bookmarks.find(b => b.id === id)
  if (!bookmark) throw new Error('Bookmark not found')
  if (groupId !== undefined && !window.store.bookmarkGroups.find(g => g.id === groupId)?.bookmarkIds?.includes(id)) {
    throw new Error('Bookmark is outside the requested folder')
  }
  const type = getBookmarkType(bookmark)
  const { properties } = getBookmarkEditSchema({ type }, options)
  if (!updates || typeof updates !== 'object' || Array.isArray(updates) || !Object.keys(updates).length) {
    throw new Error('Expected a non-empty bookmark patch')
  }
  for (const [key, value] of Object.entries(updates)) {
    if (!Object.hasOwn(properties, key)) throw new Error(`Unknown editable field: ${key}`)
    if (!matchesField(value, properties[key])) throw new Error(`Invalid value for ${key}`)
  }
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
    for (const key of ['loginPrompt', 'passwordPrompt']) {
      if (Object.hasOwn(updates, key)) {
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
      if (stepType === 'key' && !keySequence(step.key)) throw new Error('Unknown quick command key')
    }
  }
  const { errors } = validateBookmarkData(next)
  if (errors.length) throw new Error(errors.join(', '))
  if (type === 'ssh' && next.enableSsh === false && next.enableSftp === false) {
    throw new Error('SSH or SFTP must remain enabled')
  }
  if (type === 'web' && Object.hasOwn(updates, 'url')) {
    const url = parseWebBookmarkUrl(updates.url)
    if (!url) throw new Error('Invalid HTTP(S) bookmark URL')
    if (url.password.toUpperCase() === encodeURIComponent(credentialMask)) {
      const previous = parseWebBookmarkUrl(bookmark.url)
      if (!previous?.password || previous.origin !== url.origin || previous.username !== url.username) {
        throw new Error('Cannot reuse a masked password for a different origin or username')
      }
      url.password = previous.password
      return { ...updates, url: url.href }
    }
  }
  return { ...updates }
}

export function editBookmark (args, options) {
  // Re-read the bookmark after approval, since it may have changed in the meantime.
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
