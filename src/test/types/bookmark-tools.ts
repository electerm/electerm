import ExportBookmarksModal from '../../client/components/bookmark-export/export-bookmarks-modal'
import type { SelectedFile } from '../../client/components/common/upload'
import LoadSshConfigs from '../../client/components/ssh-config/load-ssh-configs'
import LoadSshConfigsItem from '../../client/components/ssh-config/load-ssh-configs-item'
import SshConfigLoadNotify from '../../client/components/ssh-config/ssh-config-load-notify'
import BookmarkToolbar from '../../client/components/tree-list/bookmark-toolbar'
import { beforeBookmarkUpload, bookmarkUpload } from '../../client/components/tree-list/bookmark-upload'
import MoveItemModal from '../../client/components/tree-list/move-item-modal'

const { store } = window
declare const file: SelectedFile
beforeBookmarkUpload(file) satisfies Promise<false>
bookmarkUpload(file, { overwrite: true })
const result = await bookmarkUpload({ fileContent: '[]' })
result.ok satisfies boolean
result.cancelled satisfies boolean | undefined
// @ts-expect-error Import failures can contain arbitrary thrown values.
result.error.message.toUpperCase()
// @ts-expect-error Only a boolean enables replacing matching IDs.
bookmarkUpload(file, { overwrite: 'yes' })
// @ts-expect-error A widget must supply its JSON as text.
bookmarkUpload({ fileContent: [] })

const bookmarks = [{ id: 7 }, { id: '7' }]
const bookmarkGroups = [{ id: 1, bookmarkIds: [7, '7'] }]
declare const onClick: () => void
BookmarkToolbar({
  bookmarks,
  bookmarkGroups,
  onNewBookmark: onClick,
  onNewBookmarkGroup: onClick,
  onExport: onClick,
  onSshConfigs: onClick
})
MoveItemModal({ store })
MoveItemModal({ store: { openMoveModal: true, moveItem: bookmarks[0], moveItemIsGroup: false, bookmarkGroups } })
if (store.bookmarkExport) ExportBookmarksModal({ request: store.bookmarkExport })
ExportBookmarksModal({ request: { filter: {}, ids: [7, '7'], requestedAt: 1 } })
// @ts-expect-error An export request must contain IDs, not bookmark records.
ExportBookmarksModal({ request: { filter: {}, ids: bookmarks, requestedAt: 1 } })

// @ts-expect-error The raw SSH preview cannot be treated as validated host settings.
store.addSshConfigs(store.sshConfigs)
LoadSshConfigs(store)
SshConfigLoadNotify(store)
LoadSshConfigsItem({
  item: store.sshConfigs[0],
  index: 0,
  onDelete: index => index.toFixed(),
  onUpdate (index, edited) {
    index satisfies number
    // @ts-expect-error Editing JSON does not validate connection fields.
    edited.host.toUpperCase()
  }
})
