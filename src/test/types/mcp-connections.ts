export {}

const { store } = window

store.mcpAddBookmark({ host: 'example.test', identityFiles: ['/key'] }) satisfies Promise<{ id: string }>
store.mcpEditBookmark({ id: 7, updates: { title: 'Renamed', enableSftp: false } })
store.mcpOpenBookmark({ id: 'saved' })
store.mcpAddBookmarkGroup({ title: 'Servers', parentId: 1 })
store.mcpExportBookmarks({ types: ['ssh'], hasPrivateKey: true, group: 'Servers' }).matched.toFixed()
store.mcpOpenTab({ type: 'web', url: 'https://example.test' }).tabId.trim()
store.mcpOpenTab({ type: 'serial', path: '/dev/ttyUSB0', baudRate: 9600 })
store.mcpOpenTab({ type: 'local' })
store.mcpGetActiveTab().tab?.id.trim()
store.mcpSwitchTab({ tabId: store.mcpListTabs()[0].id })
store.mcpReloadTab({})
store.mcpListBookmarkGroups() satisfies typeof store.bookmarkGroups

// @ts-expect-error The cloned group list retains the store's array type.
store.mcpListBookmarkGroups().get('group')
// @ts-expect-error Sanitized bookmarks do not retain typed credential values.
store.mcpGetBookmark({ id: 7 }).password.trim()
// @ts-expect-error Edits cannot replace a stored identity.
store.mcpEditBookmark({ id: 'saved', updates: { id: 'new' } })
// @ts-expect-error Exports accept a presence flag only.
store.mcpExportBookmarks({ password: 'secret' })
// @ts-expect-error A group needs a title.
store.mcpAddBookmarkGroup({ parentId: 'root' })
// @ts-expect-error An omitted protocol defaults to SSH, which needs a host.
store.mcpAddBookmark({ title: 'Missing host' })
// @ts-expect-error A web tab needs a URL.
store.mcpOpenTab({ type: 'web', host: 'example.test' })
// @ts-expect-error The layout owns the batch.
store.mcpOpenTab({ type: 'local', batch: 1 })
// @ts-expect-error Only reload defaults to the active tab.
store.mcpCloseTab({})
// @ts-expect-error Live tab IDs are strings.
store.mcpDuplicateTab({ tabId: 7 })
