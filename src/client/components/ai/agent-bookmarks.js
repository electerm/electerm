import { bookmarkSchemas } from '../../common/bookmark-schemas'
import { getBookmarkType } from '../../common/bookmark-export-filter'
import { z } from '../../common/zod'
import { validateBookmarkData } from '../bookmark-form/fix-bookmark-default'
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
        updates: { type: 'object', minProperties: 1, additionalProperties: true }
      },
      required: ['id', 'updates'],
      additionalProperties: false
    }
  }
}

const port = { type: 'integer', minimum: 1, maximum: 65535 }
const level = { type: 'integer', minimum: 0, maximum: 9 }

export function getBookmarkEditSchema ({ type }) {
  if (!Object.hasOwn(bookmarkSchemas, type)) throw new Error('Unsupported bookmark type')
  const { properties } = z.toJSONSchema(z.object(bookmarkSchemas[type]))
  delete properties.displayRaw // stripped by the MCP edit handler
  for (const key of ['host', 'path', 'url']) {
    if (properties[key]) properties[key].pattern = '\\S'
  }
  if (properties.port) Object.assign(properties.port, port)
  if (type === 'vnc') {
    Object.assign(properties.qualityLevel, level)
    Object.assign(properties.compressionLevel, level)
  }
  if (type === 'ssh') {
    const hop = properties.connectionHoppings.items.properties
    hop.host.pattern = '\\S'
    Object.assign(hop.port, port)
    properties.sshTunnels.description = 'SSH tunnels. For dynamicForward supply the local port, for remoteDynamicForward the remote port, and for other forwards both ports.'
    const tunnel = properties.sshTunnels.items.properties
    tunnel.sshTunnel.enum = [...tunnel.sshTunnel.enum, 'remoteDynamicForward']
    Object.assign(tunnel.sshTunnelRemotePort, port)
    Object.assign(tunnel.sshTunnelLocalPort, port)
  }
  return { type: 'object', properties, minProperties: 1, additionalProperties: false }
}

function matchesField (value, schema) {
  if (schema.type === 'array') {
    return Array.isArray(value) && value.every(item => matchesField(item, schema.items))
  }
  if (schema.type === 'integer') {
    return Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum
  }
  if (schema.type === 'number') return Number.isFinite(value)
  if (schema.pattern && (typeof value !== 'string' || !new RegExp(schema.pattern).test(value))) return false
  if (schema.type === 'object') {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      (schema.required || []).every(key => Object.hasOwn(value, key)) &&
      Object.entries(value).every(([key, v]) =>
        Object.hasOwn(schema.properties, key) && matchesField(v, schema.properties[key]))
  }
  const valueType = typeof value
  return valueType === schema.type && (!schema.enum || schema.enum.includes(value))
}

export function validateBookmarkEdit ({ id, updates }) {
  const bookmark = window.store.bookmarks.find(b => b.id === id)
  if (!bookmark) throw new Error('Bookmark not found')
  const type = getBookmarkType(bookmark)
  const { properties } = getBookmarkEditSchema({ type })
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
  const { errors } = validateBookmarkData(next)
  if (errors.length) throw new Error(errors.join(', '))
  if (type === 'ssh' && next.enableSsh === false && next.enableSftp === false) {
    throw new Error('SSH or SFTP must remain enabled')
  }
}

export function editBookmark (args) {
  // Re-read the bookmark after approval, since it may have changed in the meantime.
  validateBookmarkEdit(args)
  const updates = { ...args.updates }
  if (updates.connectionHoppings) updates.hasHopping = updates.connectionHoppings.length > 0
  for (const field of ['connectionHoppings', 'sshTunnels']) {
    // Both form editors use row IDs for editing, reordering and removal.
    if (updates[field]) updates[field] = updates[field].map(row => ({ ...row, id: uid() }))
  }
  return window.store.mcpEditBookmark({ id: args.id, updates })
}
