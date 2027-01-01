/**
 * Lightweight zod replacement (ES module version for client)
 * Covers only the API surface used in the project:
 * z.string(), z.number(), z.boolean(),
 * z.enum(), z.object(), z.array(),
 * .optional(), .describe(), z.toJSONSchema()
 */

export interface JsonSchema {
  type?: 'string' | 'number' | 'boolean' | 'object' | 'array'
  description?: string
  enum?: readonly string[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema | undefined>
  required?: string[]
}

class ZodType<Name extends string = string> {
  declare _typeName: Name
  declare _optional: boolean
  declare _description: string | undefined
  declare _meta: object
  declare ['~standard']: { type: Name }

  constructor (typeName: Name, meta: object = {}) {
    this._typeName = typeName
    this._optional = false
    this._description = undefined
    this._meta = meta
    this['~standard'] = { type: typeName }
  }

  optional () {
    const clone = this._clone()
    clone._optional = true
    return clone
  }

  describe (desc: string) {
    const clone = this._clone()
    clone._description = desc
    return clone
  }

  _clone () {
    const clone: this = Object.create(Object.getPrototypeOf(this))
    Object.assign(clone, this)
    clone['~standard'] = { ...this['~standard'] }
    return clone
  }

  _toJsonSchema (): JsonSchema {
    throw new Error('_toJsonSchema not implemented for ' + this._typeName)
  }
}

export type ZodShape = Record<string, ZodType>

type FieldSchema<T extends ZodType> = ReturnType<T['_toJsonSchema']> & { description?: string }

type ObjectSchema<S extends ZodShape = ZodShape> = {
  type: 'object'
  properties: {
    -readonly [K in keyof S]: FieldSchema<S[K]> | ({} extends Record<K, unknown> ? undefined : never)
  }
  required?: string[]
}

type SchemaOf<T> = T extends ZodType ? FieldSchema<T>
  : T extends ZodShape ? ObjectSchema<T> : JsonSchema

interface ToJsonSchema {
  <T> (schema: T): SchemaOf<T>
}

class ZodString extends ZodType<'string'> {
  constructor () {
    super('string')
  }

  _toJsonSchema () {
    return { type: 'string' as const }
  }
}

class ZodNumber extends ZodType<'number'> {
  constructor () {
    super('number')
  }

  _toJsonSchema () {
    return { type: 'number' as const }
  }
}

class ZodBoolean extends ZodType<'boolean'> {
  constructor () {
    super('boolean')
  }

  _toJsonSchema () {
    return { type: 'boolean' as const }
  }
}

class ZodEnum<Values extends readonly string[]> extends ZodType<'enum'> {
  declare _meta: { values: Values }

  constructor (values: Values) {
    super('enum', { values })
  }

  _toJsonSchema () {
    return { type: 'string' as const, enum: this._meta.values }
  }
}

const schemaToJsonSchema = ((schema: unknown): JsonSchema => {
  if (!schema) {
    return {}
  }
  if (schema instanceof ZodType) {
    const base = schema._toJsonSchema()
    if (schema._description) {
      base.description = schema._description
    }
    return base
  }
  if (typeof schema === 'object' && !Array.isArray(schema)) {
    return objectShapeToJsonSchema(schema)
  }
  return {}
}) as ToJsonSchema

class ZodArray<Item extends ZodType | ZodShape> extends ZodType<'array'> {
  declare _meta: { itemSchema: Item }

  constructor (itemSchema: Item) {
    super('array', { itemSchema })
  }

  _toJsonSchema () {
    const items = schemaToJsonSchema(this._meta.itemSchema)
    return { type: 'array' as const, items }
  }
}

class ZodObject<S extends ZodShape> extends ZodType<'object'> {
  declare _meta: { shape: S }

  constructor (shape: S) {
    super('object', { shape })
  }

  _toJsonSchema (): ObjectSchema<S> {
    const properties: Record<string, JsonSchema> = {}
    const required: string[] = []
    const shape: ZodShape = this._meta.shape || {}
    for (const [key, schema] of Object.entries(shape)) {
      properties[key] = schemaToJsonSchema(schema)
      if (schema._description) {
        properties[key].description = schema._description
      }
      if (!schema._optional) {
        required.push(key)
      }
    }
    const result: ObjectSchema = { type: 'object', properties }
    if (required.length > 0) {
      result.required = required
    }
    return result as ObjectSchema<S>
  }
}

function objectShapeToJsonSchema (shape: object) {
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  for (const [key, value] of Object.entries(shape)) {
    if (value instanceof ZodType) {
      properties[key] = schemaToJsonSchema(value)
      if (value._description) {
        properties[key].description = value._description
      }
      if (!value._optional) {
        required.push(key)
      }
    }
  }
  const result: ObjectSchema = { type: 'object', properties }
  if (required.length > 0) {
    result.required = required
  }
  return result
}

function toJSONSchema (schema: unknown): JsonSchema {
  if (schema instanceof ZodType) {
    return schema._toJsonSchema()
  }
  if (typeof schema === 'object' && schema !== null) {
    const hasZodValues = Object.values(schema).some(
      v => v instanceof ZodType
    )
    if (hasZodValues) {
      return objectShapeToJsonSchema(schema)
    }
  }
  return { type: 'object', properties: {} }
}

interface ObjectBuilder {
  <S extends ZodShape> (shape: S): ZodObject<S>
  (shape?: null): ZodObject<{}>
}

const object: ObjectBuilder = (shape?: ZodShape | null) => new ZodObject(shape || {})

export const z = {
  string: () => new ZodString(),
  number: () => new ZodNumber(),
  boolean: () => new ZodBoolean(),
  enum: <const Values extends readonly string[]> (values: Values) => new ZodEnum(values),
  object,
  array: <Item extends ZodType | ZodShape> (itemSchema: Item) => new ZodArray(itemSchema),
  toJSONSchema: toJSONSchema as ToJsonSchema
}

export { ZodType, schemaToJsonSchema }
