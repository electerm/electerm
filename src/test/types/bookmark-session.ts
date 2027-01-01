import { getBookmarkPasswordRequest, openBookmarkSession } from '../../client/common/bookmark-password.ts'

const request = getBookmarkPasswordRequest()
if (request) {
  request.answers.set('prompt', { username: 'ops', password: 'fixture' })
  // @ts-expect-error Only answers associated with the accepted prompt can be used.
  request.answers.set(undefined, { username: 'ops', password: 'fixture' })
  if (request.kind === 'new') request.template.host?.toLowerCase()
  // @ts-expect-error Saved bookmark targets do not carry a new bookmark template.
  if (request.kind === 'bookmark') request.template.host.trim()
}

declare const store: Parameters<typeof openBookmarkSession>[1]
const options = { tabId: 'tab', from: 'bookmarks', srcId: 13 }
const result = await openBookmarkSession(options, store, async () => ({ pid: 'terminal', port: 22 }))
result.port.toFixed()
openBookmarkSession(options, store, async () => undefined)
openBookmarkSession(options, store, () => 'failed')
