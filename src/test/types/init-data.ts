import { buildInitData, toItems } from '../../client/common/init-data.ts'

const rows = [{ _id: 1, host: 'db', password: 'encoded', passwordEncrypted: true }] as const
const item = toItems(rows, [1, '1'])[0]
item.host.toUpperCase()
item.id satisfies string | number
// @ts-expect-error The store uses id instead of _id.
item._id.toString()
// @ts-expect-error Decoding may remove the legacy flag.
item.passwordEncrypted satisfies true
// @ts-expect-error The saved order contains only string or number IDs.
toItems(rows, [false])

const tables = { bookmarks: { rows }, history: { rows: [{ _id: 'h', command: 'ls' }] } }
const fields = buildInitData({ tables }, ['bookmarks'])
// @ts-expect-error Incomplete startup data requires a fallback.
fields.lastDataUpdateTime.toFixed()
fields?.lastDataUpdateTime.toFixed()
fields?.bookmarks?.[0].host.toUpperCase()
// @ts-expect-error The returned fields exclude unrequested tables.
fields?.history?.length.toFixed()

declare const dynamicTables: Record<string, { rows: typeof rows }>
declare const name: string
const dynamic = buildInitData({ tables: dynamicTables }, [name])
// @ts-expect-error A runtime key may refer to lastDataUpdateTime.
dynamic?.[name]?.length.toFixed()

const shadowed = [{ _id: 1, id: undefined }]
// @ts-expect-error A supplied id replaces _id even when its value is undefined.
toItems(shadowed)[0].id.toString()
const loaded = buildInitData({ tables: { bookmarks: { rows: shadowed } } }, ['bookmarks'])
// @ts-expect-error The batched transform uses the same row semantics.
loaded?.bookmarks?.[0].id.toString()
