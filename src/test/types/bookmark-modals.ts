import type { DataId } from '../../client/common/bookmark-types'
import AIBookmarkForm from '../../client/components/bookmark-form/ai-bookmark-form'
import type BookmarkFromHistoryModal from '../../client/components/bookmark-form/bookmark-from-history-modal'
import CopyBookmark from '../../client/components/bookmark-form/copy-bookmark'
import BookmarkTreeSelect from '../../client/components/bookmark-form/tree-select'
import { refsStatic } from '../../client/components/common/ref'
import type { BookmarkFormValues } from '../../client/types/bookmark-form'

const { bookmarks, bookmarkGroups, history } = window.store
declare const dialog: BookmarkFromHistoryModal
refsStatic.add('bookmark-from-history-modal', dialog)
const modal = refsStatic.get('bookmark-from-history-modal')
const { tab } = history[0]
if (tab) modal?.show(tab)
modal?.show({ host: 'example.org', port: '22', profile: 7 })
dialog.state.selectedCategory satisfies DataId
dialog.buildBookmark()?.id satisfies DataId | undefined
// @ts-expect-error The public ref exposes only the history action.
modal?.handleConfirm()
// @ts-expect-error A history tab requires a string or numeric port.
modal?.show({ port: false })

AIBookmarkForm({ onCancel: () => window.store.hideSettingModal() })
// @ts-expect-error Cancelling the AI form supplies no bookmark.
AIBookmarkForm({ onCancel: (bookmark: BookmarkFormValues) => bookmark.id })

declare const draft: BookmarkFormValues
CopyBookmark({ getValues: () => draft })
CopyBookmark({ getValues: () => bookmarks[0] })
// @ts-expect-error SFTP paths are strings.
CopyBookmark({ getValues: () => ({ startDirectory: false }) })

BookmarkTreeSelect({ bookmarks, bookmarkGroups, type: 'delete' })
BookmarkTreeSelect({
  bookmarks: [{ id: 7 }, { id: '7' }],
  bookmarkGroups: [{ id: 1, bookmarkIds: [7, '7'], bookmarkGroupIds: null }],
  type: 'open',
  expandedKeys: [1],
  checkedKeys: [7, '7'],
  onCheck: keys => window.store.openBookmarks(keys)
})
// @ts-expect-error The selection can contain both numeric and string IDs.
BookmarkTreeSelect({ bookmarks, bookmarkGroups, onExpand: (keys: string[]) => keys })
// @ts-expect-error Every tree row needs an ID.
BookmarkTreeSelect({ bookmarks: [{ host: 'example.org' }], bookmarkGroups })
