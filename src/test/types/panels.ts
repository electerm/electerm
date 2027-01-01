import type { TabsProps } from 'antd'
import store from '../../client/store/index.ts'

store.toggleInfoPanel()
window.store.openInfoPanel()
// @ts-expect-error Manate's action wrapper must preserve the zero-argument signature.
store.toggleInfoPanel(true)
// @ts-expect-error A terminal ref cannot leak an untyped result through the store.
window.store.openInfoPanelAction().then(() => {})

store.setLeftSidePanelWidth(320)
store.setRightSidePanelWidth(500)
store.setAddPanelWidth(400)
store.setRightPanelPinned(true)
store.setCmdHistoryInRightPanel(false)
store.setQuickCommandsInRightPanel(true)
// @ts-expect-error The store takes pixel counts.
store.setLeftSidePanelWidth('50%')
// @ts-expect-error Only persistence serializes the pin preference.
store.setRightPanelPinned('false')

store.openLeftSidePanel()
store.openLeftSidePanel('history')
store.setOpenedSideBar('')
store.handlePin()
store.handleSidebarPanelTab('bookmarks')
store.handleSidebarPanelTab satisfies NonNullable<TabsProps['onChange']>
// @ts-expect-error The info panel belongs on the right.
store.openLeftSidePanel('info')

store.zoom()
store.zoom(store.config.zoom, false, true)
store.zoom(-0.25, true)
// @ts-expect-error A temporary zoom uses a boolean flag.
store.zoom(1, false, 1)
store.openAbout()
store.openAbout('cmd')
window.pre.ipcOnEvent('open-about', store.openAbout)
