import type { BookmarkGroup } from '../../client/common/bookmark-types'
import { fetchInitDataAll, find, findOne, getData, insert, remove, saveChatImageTurn, update } from '../../client/common/db.ts'
import { encodeSyncData } from '../../client/common/sync-data-codec.ts'

fetchInitDataAll(['bookmarks', 'addressBookmarksLocal'])
// @ts-expect-error Only the supported startup tables can be read.
fetchInitDataAll(['unknown'])
getData('bookmarks:order').then(order => order?.includes(1))
getData('lastDataUpdateTime').then(time => time?.toFixed())
insert('bookmarks', [{ id: 1, title: 'old' }, { id: '1', title: 'new' }])
remove('bookmarks', 1)
// @ts-expect-error A row removal requires its own ID.
remove('bookmarks')
find('bookmarks').then(rows => rows.map(row => row.id))
encodeSyncData([{ id: 1 }], undefined, 'bookmarks') satisfies Promise<string>
const turn = await saveChatImageTurn({
  id: 'turn',
  chatSessionId: 'session',
  prompt: 'Review',
  attachments: [{ name: 'photo.png', size: 10, tempImage: 'paste' }]
})
turn.prompt.trim()
turn.attachments[0].imageFile?.trim()

// @ts-expect-error An array of primitive values is not a batch of rows.
insert('bookmarks', [1, 2, 3])
// @ts-expect-error Row IDs must be data IDs even inside a batch.
insert('bookmarks', [{ id: false }])
// @ts-expect-error An object is not a valid legacy ID.
insert('bookmarks', [{ _id: {} }])
// @ts-expect-error A supplied undefined id shadows _id in the per-table fallback.
find('bookmarks').then(rows => rows[0].id.toString())
// @ts-expect-error The single-row fallback has the same shadowing behavior.
findOne('bookmarks', 1).then(row => row?.id.toString())

declare const group: BookmarkGroup
insert('bookmarkGroups', group)
insert('bookmarkGroups', [group])
update(group.id, group, 'bookmarkGroups')
update('bookmarks:order', [1, '2'])
update('lastDataUpdateTime', 7)
update('a', { path: '/tmp' }, 'addressBookmarksLocal')
// @ts-expect-error Undefined IDs must never request deletion of a collection.
find('bookmarks').then(rows => remove('bookmarks', rows[0].id))
// @ts-expect-error Passwords have to be text.
insert('bookmarks', { id: 7, password: 2 })
// @ts-expect-error Order is a sequence of IDs.
update('bookmarks:order', 'invalid')
// @ts-expect-error Update timestamps are numeric.
update('lastDataUpdateTime', { invalid: true })
// @ts-expect-error Collection updates require a row.
update('a', null, 'bookmarks')
// @ts-expect-error A row update uses valid data IDs.
update('a', { id: false }, 'bookmarks')
