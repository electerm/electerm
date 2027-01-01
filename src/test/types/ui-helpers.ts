import createTitle, { createTitleTag, createTitleWithTag } from '../../client/common/create-title.tsx'
import download from '../../client/common/download.tsx'
import Fetch, { handleErr } from '../../client/common/fetch.tsx'
import { pendingTermOfUse, requireTermOfUse } from '../../client/common/term-of-use.tsx'
import { getMessageIcon } from '../../client/common/icon-helpers.tsx'
import type { ReactNode } from 'react'

createTitle(window.store.tabs[0], true, { hideIP: true }).trim()
createTitleTag({ icon: 'builtin:ubuntu' }) satisfies ReactNode
createTitleWithTag({ title: 'local', color: 'red' }) satisfies ReactNode
getMessageIcon('info') satisfies ReactNode
download('export.json', '{}') satisfies Promise<boolean>
// @ts-expect-error The download API accepts text.
download('export.json', {})
pendingTermOfUse('sync').trim()
requireTermOfUse('ai', () => 'ready') satisfies string | undefined
// @ts-expect-error Terms are specific to sync or AI.
requireTermOfUse('other', () => true)
handleErr(new Error('offline'))
handleErr(new Response(null, { status: 404 }))
const result = await Fetch.get('/demo')
// @ts-expect-error Callers need to narrow a JSON response.
result.trim()
