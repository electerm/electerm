import type { StoredWorkspace } from '../../client/store/workspace'

const { store } = window
const tab = store.tabs[0]
store.cloneToNextLayout()
store.cloneToNextLayout(store.currentTab)
store.distributeTabs(2)
store.fixActiveTabIds(2)
store[`activeTabId${tab.batch}`] = tab.id
store.notifyTabOnData(tab.id, Date.now())
store.notifyTabBell(tab.id, 'done')
store.notifyTabPasswordPrompt(tab.id)
store.clearTabPasswordPrompt(tab.id)
// @ts-expect-error Cloning requires a live tab, not its ID.
store.cloneToNextLayout(tab.id)
// @ts-expect-error Each pane points to a live string ID.
store[`activeTabId${tab.batch}`] = 1
// @ts-expect-error Tab activity timestamps are milliseconds.
store.notifyTabOnData(tab.id, 'now')
// @ts-expect-error Bell messages are text.
store.notifyTabBell(tab.id, false)

store.setItems('workspaces', [
  { id: 'legacy', name: 'Legacy' },
  { id: 'mixed', name: 'Mixed', layout: 'c2', tabsByBatch: { 1: [{ srcId: 3 }, { srcId: '3' }] } }
])
const saved = store.saveWorkspace('Example')
saved satisfies StoredWorkspace
saved.createdAt.toFixed()
saved.tabsByBatch[0]?.[0].sshSftpSplitView satisfies boolean | undefined
store.saveWorkspace(saved.name, saved.id)
store.switchWorkspace(saved.id)
store.loadWorkspaceState(store.getCurrentWorkspaceState())
store.loadWorkspaceState(store.workspaces[0])
// @ts-expect-error Stored rows may predate layout snapshots.
store.workspaces[0].layout.trim()
// @ts-expect-error Only bookmark references and view flags persist.
store.getCurrentWorkspaceState().tabsByBatch[0]?.[0].password?.trim()
// @ts-expect-error Bookmark references keep their primitive ID.
store.editItem(saved.id, { tabsByBatch: { 0: [{ srcId: false }] } }, 'workspaces')
// @ts-expect-error The startup setting identifies a workspace by string.
store.loadWorkspace(3)
