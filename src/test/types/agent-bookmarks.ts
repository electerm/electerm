// The dispatcher receives unchecked JSON. Each operation validates its own input.
import {
  deleteBookmarks, editBookmark, getBookmarkDeletion, getBookmarkEditSchema,
  loadBookmarkEditOptions, validateBookmarkEdit
} from '../../client/components/ai/agent-bookmarks'
import { addQuickCommand, addTheme } from '../../client/components/ai/agent-creators'
import { listSettings, updateSetting, validateSetting } from '../../client/components/ai/agent-settings'

declare const args: Record<string, unknown>
const options = await loadBookmarkEditOptions(args)
options.algorithms?.kex satisfies string[] | undefined
options.serverEncodings satisfies string[] | undefined
getBookmarkEditSchema(args, options).additionalProperties satisfies false
const patch = validateBookmarkEdit(args, options)
patch.connectionHoppings?.[0].host.trim()
patch.quickCommands?.[0].commands?.[0].command?.trim()
patch.port satisfies number | undefined
// @ts-expect-error Session-only fields are excluded from editable properties.
patch.displayRaw = true
editBookmark(args, options).success satisfies boolean

const reviewed = getBookmarkDeletion({ ids: ['7', 7] })
reviewed.bookmarks[0].id satisfies string | number
deleteBookmarks(args, reviewed).deleted satisfies number
// @ts-expect-error Deletion must use the reviewed bookmarks.
deleteBookmarks(args, options)
// @ts-expect-error A deletion preview has no encoding or algorithm choices.
editBookmark(args, reviewed)

addTheme(args).name.trim()
addQuickCommand(args).id.trim()
validateSetting(args).reloadRequired satisfies boolean | undefined
const result = listSettings(args)
if (!Array.isArray(result)) {
  result.key.trim()
  // @ts-expect-error Listing a setting must not expose its save method.
  result.save()
}
const saved = await updateSetting(args)
saved.updated.trim()
