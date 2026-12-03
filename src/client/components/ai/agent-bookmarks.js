import { bookmarkSchemas } from '../../common/bookmark-schemas'
import { getBookmarkType } from '../../common/bookmark-export-filter'
import { z } from '../../common/zod'
import { validateBookmarkData } from '../bookmark-form/fix-bookmark-default'

export const editBookmarkTool = {
  type: 'function',
  function: {
    name: 'edit_bookmark',
    strict: false,
    description: 'Edit an existing saved bookmark by ID. Pass only the fields to change, using the field names and types from add_bookmark for that connection type. For example, updates: {"enableSftp":false} disables SFTP on an SSH bookmark. Arrays replace the entire saved list.',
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

function matchesField (value, schema) {
  if (schema.type === 'array') {
    return Array.isArray(value) && value.every(item => matchesField(item, schema.items))
  }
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
  if (!Object.hasOwn(bookmarkSchemas, type)) throw new Error('Unsupported bookmark type')
  if (!updates || typeof updates !== 'object' || Array.isArray(updates) || !Object.keys(updates).length) {
    throw new Error('Expected a non-empty bookmark patch')
  }
  const fields = bookmarkSchemas[type]
  for (const [key, value] of Object.entries(updates)) {
    // displayRaw is session state stripped by the MCP store handler.
    if (key === 'displayRaw' || !Object.hasOwn(fields, key)) throw new Error(`Unknown editable field: ${key}`)
    if (!matchesField(value, z.toJSONSchema(fields[key]))) throw new Error(`Invalid value for ${key}`)
  }
  const next = { ...bookmark, ...updates, type }
  const { errors } = validateBookmarkData(next)
  if (errors.length) throw new Error(errors.join(', '))
  if (type === 'ssh' && next.enableSsh === false && next.enableSftp === false) {
    throw new Error('SSH or SFTP must remain enabled')
  }
}
