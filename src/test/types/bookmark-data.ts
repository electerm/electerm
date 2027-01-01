// Compile-only assertions for collection keys and caller-owned data.
import { buildConst } from '../../client/common/build-const.ts'
import buildMap from '../../client/common/build-map.ts'
import compare from '../../client/common/data-compare.ts'
import { buildBookmarkExportPayload, filterBookmarksForExport } from '../../client/common/bookmark-export-filter.ts'
import parseBookmarkImport from '../../client/common/parse-bookmark-import.ts'
import { getRootBookmarkGroups, mapBookmarkGroupTree } from '../../client/common/bookmark-group-tree.ts'
import getSourceBookmark from '../../client/common/get-source-bookmark.ts'
import { normalizeImportIds } from '../../client/common/validate-import-ids.ts'

const names = buildConst(['ssh', 'ftp'])
names.ssh satisfies 'ssh'
// @ts-expect-error Only the supplied names are present.
names.local.toUpperCase()

const bookmarks = [{ id: 1, host: 'server' }]
const byId = buildMap(bookmarks)
byId.get(1)?.host.toUpperCase()
// @ts-expect-error A numeric map does not contain string keys.
byId.get('1')
buildMap([{ host: 'server' }], 'host').get('server')?.host.toUpperCase()
// @ts-expect-error The default map key requires an id.
buildMap([{ host: 'server' }])
// @ts-expect-error A custom map key must exist on each item.
buildMap(bookmarks, 'missing')

getSourceBookmark({ from: 'bookmarks', srcId: 1 }, { bookmarksMap: byId })?.host.toUpperCase()
const changes = compare(bookmarks, [{ id: 1, url: 'example.org' }])
changes.removed[0].host.toUpperCase()
changes.updated[0].url.toUpperCase()
// @ts-expect-error Updated rows have the incoming shape.
changes.updated[0].host.toUpperCase()

const rows = normalizeImportIds([{ _id: 1, host: 'server' }], 'bookmarks')
rows[0].host.toUpperCase()
rows[0].id satisfies string | number
// @ts-expect-error Legacy IDs are removed from the normalized rows.
rows[0]._id.toString()

const groups = [{ id: 'a', bookmarkIds: [1], color: 'blue' }]
const exported = buildBookmarkExportPayload(bookmarks, groups, [1])
exported.bookmarks[0].host.toUpperCase()
exported.bookmarkGroups[0].color.toUpperCase()
const tree = mapBookmarkGroupTree(groups, {
  mapBookmark: id => ({ id }),
  mapGroup: (group, children) => children.length ? { color: group.color, children } : null
})
tree[0].color.toUpperCase()

const legacy = [{ id: 'a', title: 'group', bookmarkIds: [1, 2], bookmarkGroupIds: null }]
const filtered = buildBookmarkExportPayload(bookmarks, legacy, [1]).bookmarkGroups[0]
filtered.title.toUpperCase()
filtered.bookmarkGroupIds satisfies (number | string)[]
const tuples = [{ id: 'a', bookmarkIds: [2, 1] }] as const
const retainedIds = buildBookmarkExportPayload(bookmarks, tuples, [1]).bookmarkGroups[0].bookmarkIds
// @ts-expect-error Filtering can remove the original first ID.
retainedIds[0] satisfies 2

const imported = parseBookmarkImport({ bookmarks, bookmarkGroups: groups })
const roundTrip = buildBookmarkExportPayload(imported.bookmarks, imported.bookmarkGroups, [1])
getRootBookmarkGroups(roundTrip.bookmarkGroups)
const counts = filterBookmarksForExport(roundTrip.bookmarks, roundTrip.bookmarkGroups).byType
counts.ssh?.toFixed()
// @ts-expect-error No count is recorded for unmatched types.
counts.ftp.toFixed()

const subset = buildConst(['ssh', 'ftp'].slice(1))
subset.ftp?.toUpperCase()
// @ts-expect-error A runtime list may omit this name.
subset.ssh.toUpperCase()
const dynamic = buildConst([String('ssh')])
// @ts-expect-error Even a fixed-length list may contain a dynamic string.
dynamic.ftp.toUpperCase()

const either = buildConst([Math.random() ? 'ssh' : 'ftp', 'web'])
either.web satisfies 'web'
// @ts-expect-error Only one of ssh and ftp is present.
either.ssh.toUpperCase()
const lists = buildConst(Math.random() ? ['ssh'] as const : ['ftp'] as const)
// @ts-expect-error The selected list might not contain ftp.
lists.ftp.toUpperCase()
