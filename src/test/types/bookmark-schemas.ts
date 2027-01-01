// Compile-only checks for the schemas used by the AI bookmark tools.
import { bookmarkSchemas } from '../../client/common/bookmark-schemas.ts'
import { z, schemaToJsonSchema, type ZodShape } from '../../client/common/zod.ts'

const parity = z.enum(['odd', 'even']).describe('Parity').optional()
parity['~standard'].type satisfies 'enum'
parity._meta.values[1] satisfies 'even'

const schema = z.toJSONSchema(z.object(bookmarkSchemas.ssh))
schema.properties.host.type satisfies 'string'
schema.properties.port.type satisfies 'number'
schema.properties.enableSftp.type satisfies 'boolean'
schema.properties.connectionHoppings.items.properties.host.type satisfies 'string'
schema.properties.authType.enum[1] satisfies 'privateKey'
schema.properties.host.description?.toUpperCase()
schemaToJsonSchema(z.array({ parity })).items.properties.parity.enum[0] satisfies 'odd'
z.toJSONSchema(bookmarkSchemas.web).properties.url.type satisfies 'string'

// @ts-expect-error Local bookmarks do not have a host.
z.toJSONSchema(bookmarkSchemas.local).properties.host.type.toUpperCase()
// @ts-expect-error The nested fields belong to SSH hops.
schema.properties.connectionHoppings.items.properties.parity.type.toUpperCase()
// @ts-expect-error Field schemas must be created with the schema builders.
z.object({ port: 22 })
// @ts-expect-error Only strings are supported as enum members.
z.enum(['ssh', 1])
// @ts-expect-error A description must be a string.
z.string().describe(false)

declare const fields: ZodShape
// @ts-expect-error A dynamic shape may omit a field.
z.toJSONSchema(fields).properties.missing.type?.toUpperCase()
declare const input: unknown
// @ts-expect-error An unknown input could be a primitive schema.
z.toJSONSchema(input).properties.host?.type?.toUpperCase()
