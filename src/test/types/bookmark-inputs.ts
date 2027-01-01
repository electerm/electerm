import type { FormInstance } from 'antd'
import type { DataId } from '../../client/common/bookmark-types'
import type { BookmarkFormValues } from '../../client/types/bookmark-form'
import AICategorySelect from '../../client/components/bookmark-form/common/ai-category-select.tsx'
import formatBookmarkGroups from '../../client/components/bookmark-form/common/bookmark-group-tree-format.ts'
import BookmarkSelect from '../../client/components/bookmark-form/common/bookmark-select.tsx'
import BookmarkCategorySelect from '../../client/components/bookmark-form/common/category-select.tsx'
import HostCheck from '../../client/components/bookmark-form/common/host-check.tsx'
import ProfileItem from '../../client/components/bookmark-form/common/profile-item.tsx'
import ProxyField from '../../client/components/bookmark-form/common/proxy.tsx'
import SerialPathSelector from '../../client/components/bookmark-form/common/serial-path-selector.tsx'
import SubmitButtons from '../../client/components/bookmark-form/common/submit-buttons.tsx'
import VvFileField from '../../client/components/bookmark-form/common/vv-file-field.tsx'

declare const form: FormInstance<BookmarkFormValues>
const { store } = window
const { bookmarks, bookmarkGroups, serials, loaddingSerials } = store

const groups = [{ id: 7, title: 'Local', color: 'red', bookmarkGroupIds: null }] as const
formatBookmarkGroups(groups, null, false, 7)[0].disabled satisfies boolean
const [tree, byId] = formatBookmarkGroups(groups, '', true)
tree[0].children?.[0].key satisfies DataId | undefined
byId.get(7)?.color satisfies 'red' | undefined
// @ts-expect-error String and numeric IDs identify different groups.
byId.get('7')
// @ts-expect-error A tree alone has no lookup method.
formatBookmarkGroups(groups).get(7)
declare const maybeMap: true | undefined
// @ts-expect-error A missing flag returns only the tree.
formatBookmarkGroups(groups, '', maybeMap)[1].get(7)

AICategorySelect({ bookmarkGroups, value: 7, onChange: id => form.setFieldsValue({ category: id }) })
BookmarkCategorySelect({ form, bookmarkGroups })
BookmarkCategorySelect({
  form,
  formData: { id: 'new-1' },
  bookmarkGroups: [{ id: 'parent', bookmarkGroupTree: groups }],
  onChange: id => { id satisfies DataId }
})
// @ts-expect-error A category can have a numeric ID.
AICategorySelect({ onChange: (id: string) => id.trim() })

BookmarkSelect({
  bookmarks,
  bookmarkGroups,
  onSelect (hop) {
    hop.bookmarkId satisfies DataId
    hop.port satisfies string | number | undefined
    hop.identityFiles?.map(file => file.trim())
    hop.kex?.join(',')
    hop.useSshAgent satisfies boolean | undefined
    // @ts-expect-error Jump hosts omit unrelated bookmark settings.
    hop.quickCommands?.slice()
  }
})
ProfileItem({ store, form, profileFilter: profile => !!profile.rdp?.username })
ProxyField({ bookmarks, rules: [{ type: 'string' }] })
SerialPathSelector({ store, serials, loaddingSerials, trim: path => path.trim() })
// @ts-expect-error Serial dropdown entries require a path.
SerialPathSelector({ serials: [{ manufacturer: 'Acme' }] })
SubmitButtons({ onSave: form.submit, onSaveAndCreateNew: form.submit, onConnect: form.submit })
HostCheck({ form })
VvFileField({ form })
const result = await window.pre.runGlobalAsync('checkHost', 'localhost', 3389)
result.port satisfies boolean
// @ts-expect-error Legacy port strings are supported, boolean ports are invalid.
window.pre.runGlobalAsync('checkHost', 'localhost', true)
