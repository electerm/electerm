import { fetchInitDataAll, find, getData, insert, remove, saveChatImageTurn } from '../../client/common/db.ts'
import { encodeSyncData } from '../../client/common/sync-data-codec.ts'

fetchInitDataAll(['bookmarks', 'addressBookmarksLocal'])
// @ts-expect-error Only the supported startup tables can be read.
fetchInitDataAll(['unknown'])
getData('bookmarks:order').then(order => order?.includes(1))
getData('lastDataUpdateTime').then(time => time?.toFixed())
insert('bookmarks', [{ id: 1, title: 'old' }, { id: '1', title: 'new' }])
remove('bookmarks', 1)
// @ts-expect-error A full collection removal must explicitly pass undefined.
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
