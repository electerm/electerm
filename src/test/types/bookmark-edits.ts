import schema, { buildPrompt } from '../../client/components/bookmark-form/bookmark-schema.ts'
import { serialEncoding, supportsTerminalEncoding } from '../../client/components/bookmark-form/common/encodes.ts'
import { bookmarkEditFields, normalizeBookmark } from '../../client/components/bookmark-form/common/edit-fields.ts'

schema.ssh.type satisfies 'ssh'
buildPrompt('Local shell') satisfies string
// @ts-expect-error The prompt takes a description, not a bookmark.
buildPrompt({ type: 'ssh' })

serialEncoding() satisfies string
serialEncoding('shift_jis').toUpperCase()
serialEncoding('unknown', null) satisfies string | null
// @ts-expect-error An invalid encoding can map to a null sentinel.
serialEncoding('unknown', null).toLowerCase()
// @ts-expect-error Encoding labels must be strings.
supportsTerminalEncoding(12)

const saved = normalizeBookmark({ id: 7, port: '22', host: 'host ', connectionHoppings: [{ host: 'jump' }] })
const patch = bookmarkEditFields(saved, { ...saved, title: 'Updated' }, ['host', 'username'] as const)
patch.host satisfies string | undefined
// @ts-expect-error Hops must be endpoints.
normalizeBookmark({ connectionHoppings: ['jump'] })
// @ts-expect-error A patch compares the names of connection fields.
bookmarkEditFields(saved, saved, [false])
