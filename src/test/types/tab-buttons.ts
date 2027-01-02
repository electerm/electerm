import { createElement, type ComponentProps } from 'react'
import AddBtn from '../../client/components/tabs/add-btn'
import type AddBtnMenu from '../../client/components/tabs/add-btn-menu'
import AppDrag from '../../client/components/tabs/app-drag'
import confirmCloseTabs from '../../client/components/tabs/confirm-close-tabs'
import confirmQuit from '../../client/components/tabs/confirm-quit'
import LayoutMenu from '../../client/components/tabs/layout-menu'
import { getLayoutIcon } from '../../client/components/tabs/layout-select'
import NoSessionPanel from '../../client/components/tabs/no-session'
import QuickConnect from '../../client/components/tabs/quick-connect'
import SessionList from '../../client/components/tabs/session-list'
import WindowControl from '../../client/components/tabs/window-control'
import WorkspaceSaveModal from '../../client/components/tabs/workspace-save-modal'
import WorkspaceSelect from '../../client/components/tabs/workspace-select'

const { store } = window
const batch = store.currentLayoutBatch
declare const onNewTab: () => void
createElement(AppDrag)
createElement(WindowControl, { store })
createElement(AddBtn, { batch, addPanelWidth: store.addPanelWidth })
declare const menu: ComponentProps<typeof AddBtnMenu>
menu.setAddPanelWidth(menu.addPanelWidth)
// @ts-expect-error The resize handle can be on either horizontal edge.
menu.menuPosition = 'top'
createElement(NoSessionPanel, { height: 500, onNewTab, onNewSsh: store.onNewSsh, batch })

// The sidebar has no fixed pane. The menu and empty pane supply one.
createElement(QuickConnect, { inputOnly: true })
createElement(QuickConnect, { batch, inputOnly: true })
createElement(QuickConnect, { batch })
// @ts-expect-error Pane indices are numeric.
createElement(QuickConnect, { batch: '1' })

const list = { tabs: store.tabs, config: store.config, batch, isMobile: store.isMobile }
createElement(SessionList, list)
confirmCloseTabs(list.tabs, onNewTab)
// @ts-expect-error A history snapshot can lack live session IDs.
createElement(SessionList, { ...list, tabs: store.history })
// @ts-expect-error Confirmation takes the action to run after the dialog closes.
confirmCloseTabs(list.tabs, store.closeTab)
confirmQuit({ onOk: onNewTab, onCancel: onNewTab })
// @ts-expect-error Cancelling must be handled: the window is waiting for it.
confirmQuit({ onOk: onNewTab })

createElement(LayoutMenu, { layout: store.layout })
createElement(getLayoutIcon('twoColumns'))
// @ts-expect-error Layout IDs are distinct from icon names.
getLayoutIcon('c2')
createElement(WorkspaceSaveModal, { store })
createElement(WorkspaceSelect, { store })
// @ts-expect-error Workspace selections use string IDs.
createElement(WorkspaceSelect, { store: { workspaces: [{ id: 1, name: 'Desk' }] } })
