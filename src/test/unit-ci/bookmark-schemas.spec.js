const { test } = require('node:test')
const assert = require('node:assert/strict')

test('client schema modifiers clone metadata and keep descriptions on nested fields', async () => {
  const { z, schemaToJsonSchema, ZodType } = await import('../../client/common/zod.ts')
  const original = z.enum(['odd', 'even'])
  const parity = original.describe('Parity').optional()
  assert.ok(parity instanceof ZodType)
  assert.equal(original._optional, false)
  assert.equal(original._description, undefined)
  assert.notEqual(original['~standard'], parity['~standard'])
  const field = { type: 'string', enum: ['odd', 'even'] }
  assert.deepEqual(z.toJSONSchema(parity), field)
  assert.deepEqual(schemaToJsonSchema(parity), { ...field, description: 'Parity' })
  assert.deepEqual(z.toJSONSchema({ parity, unrelated: false }), {
    type: 'object',
    properties: { parity: { ...field, description: 'Parity' } }
  })
  assert.deepEqual(schemaToJsonSchema(null), {})
  assert.deepEqual(z.toJSONSchema(null), { type: 'object', properties: {} })
})

test('client bookmark tool schemas preserve required fields, nested shapes and enum order', async () => {
  const { z } = await import('../../client/common/zod.ts')
  const { bookmarkSchemas } = await import('../../client/common/bookmark-schemas.ts')
  const { properties, required } = z.toJSONSchema(z.object(bookmarkSchemas.ssh))
  assert.deepEqual(required, ['title', 'host'])
  assert.deepEqual(properties.authType.enum, ['password', 'privateKey', 'profiles'])
  assert.deepEqual(properties.connectionHoppings.items.required, ['host'])
  assert.deepEqual(properties.connectionHoppings.items.properties.identityFiles.items, { type: 'string' })
  assert.deepEqual(properties.quickCommands.items.required, ['name', 'command'])
  assert.deepEqual(z.toJSONSchema(bookmarkSchemas.web).required, ['url'])
})
