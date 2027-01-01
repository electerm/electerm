import { credentialOptions, credentialTarget, providerOf, wantsProvider } from '../../client/common/credential-provider-utils.ts'
import { sanitizeBookmark } from '../../client/common/mcp-bookmark.ts'
import { decideTransferApproval, normalizeConflictPolicy } from '../../client/common/mcp-transfer-guard.ts'
import clone from '../../client/common/to-simple-obj.ts'

const bookmark = { type: 'ftp', host: 'example.org', user: 'reader', password: '', tags: ['example'] }
clone(bookmark).tags[0].toUpperCase()
// @ts-expect-error Cloning does not add fields.
clone(bookmark).missing.toFixed()
wantsProvider(bookmark) satisfies boolean
// @ts-expect-error The lookup target never includes the original password.
credentialTarget(bookmark).password.toUpperCase()
const answer = credentialOptions({ username: 'reader' }, 'ftp')
// @ts-expect-error Missing password means no connection options are supplied.
answer.user.toUpperCase()
providerOf([null, { id: 'test', state: 'ok' }])?.get.toUpperCase()
const sanitized = sanitizeBookmark(bookmark)
// @ts-expect-error Sensitive fields are stripped from the copy.
sanitized.password.toUpperCase()
// @ts-expect-error The JSON copy need not preserve the shape of nested data.
sanitized.tags[0].toUpperCase()

declare const policy: unknown
normalizeConflictPolicy(policy) satisfies 'renameAll' | 'mergeOrOverwriteAll' | null
const approval = decideTransferApproval({ direction: 'upload', strict: true })
approval.reasons[0].code satisfies 'sensitive-read' | 'sensitive-write' | 'strict-mode' | 'directory'
// @ts-expect-error Unsupported transfer direction.
decideTransferApproval({ direction: 'uploadAll' })
