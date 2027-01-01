import { collectUncategorizedBookmarks } from '../../client/common/bookmark-uncategorized.ts'
import { getColorFromCategory } from '../../client/common/get-category-color.ts'
import newTerm from '../../client/common/new-terminal.ts'
import { decObj } from '../../client/common/pass-enc.ts'
import { NewPromise } from '../../client/common/promise-timeout.ts'
import { formatFileTime, remoteStatTimes } from '../../client/common/time.ts'

const group = collectUncategorizedBookmarks([{ id: 7 }, { id: '7' }, null], [])
if (group) {
  getColorFromCategory([group], group.id).toUpperCase()
  group.bookmarkIds.push(1)
  // @ts-expect-error Legacy IDs can be numbers.
  group.bookmarkIds[0].trim()
}
const decoded = decObj({ id: 1, passwordEncrypted: true, password: '' } as const)
decoded.id satisfies 1
// @ts-expect-error Decoding can remove the flag.
decoded.passwordEncrypted satisfies true
const times = remoteStatTimes({ atime: null, mtime: 0 })
formatFileTime(times.modifyTime, times.rawModifyTime)
newTerm().id.toUpperCase()
// @ts-expect-error A fresh tab may have no title.
newTerm(true).title.trim()
new NewPromise<string>(resolve => resolve('done')).then(value => value.trim())
// @ts-expect-error The executor must resolve with the expected response.
new NewPromise<number>(resolve => resolve('done')).then(value => value.toFixed())
