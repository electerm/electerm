import { action as manateAction, type writeEmitter } from '@electerm/manate'
import {
  leftSidePanelWidthKey,
  leftSideBarOpenKey,
  rightSidebarWidthKey,
  rightPanelPinnedKey,
  cmdHistoryInRightPanelKey,
  quickCommandsInRightPanelKey,
  addPanelWidthLsKey
} from '../common/constants/storage.ts'
import * as ls from '../common/safe-local-storage'
import { refsStatic, getTerminalRef } from '../components/common/ref'

// Manate's bound export loses the generic signature of the emitter method.
const action: typeof writeEmitter.action = manateAction

export interface InfoTerminal {
  isActiveTerminal(): boolean
  handleShowInfo(): void
}

export default {
  // The footer info icon is a toggle: the same click opens and closes the
  // panel, so the trigger never has to be hunted down in the panel header.
  toggleInfoPanel: action(function () {
    const { store } = window
    const isOpen = store.rightPanelVisible && store.rightPanelTab === 'info'
    store.rightPanelVisible = !isOpen
    store.rightPanelTab = 'info'
    if (!isOpen) {
      store.openInfoPanelAction()
    }
  }),

  openInfoPanel: action(function () {
    const { store } = window
    store.rightPanelVisible = true
    store.rightPanelTab = 'info'
    store.openInfoPanelAction()
  }),

  openInfoPanelAction () {
    const { store } = window
    // Only a tab that's still starting or switching panes needs a retry.
    const term: InfoTerminal | undefined = getTerminalRef(store.activeTabId)
    if (term?.isActiveTerminal()) return term.handleShowInfo()
    setTimeout(() => {
      if (store.rightPanelVisible && store.rightPanelTab === 'info') {
        const active: InfoTerminal | undefined = getTerminalRef(store.activeTabId)
        active?.handleShowInfo()
      }
    }, 300)
  },

  // Both panel widths are desktop-only preferences: on mobile the panel is a
  // full-width drawer whose width is fixed, so a drag (or any other caller)
  // must not overwrite the desktop value that is still in localStorage.
  setLeftSidePanelWidth (v: number) {
    if (window.store.isMobile) {
      return
    }
    ls.setItem(leftSidePanelWidthKey, v)
    window.store._leftSidePanelWidth = v
  },

  toggleLeftSideBar () {
    const { store } = window
    const willOpen = !store._leftSideBarOpen
    store._leftSideBarOpen = willOpen
    ls.setItem(leftSideBarOpenKey, willOpen ? 'true' : 'false')
    if (!willOpen) {
      // hiding the bar also closes/unpins the side panel so no space is reserved
      store.handleCloseSidebar()
    }
  },

  setAddPanelWidth (v: number) {
    ls.setItem(addPanelWidthLsKey, v)
    window.store.addPanelWidth = v
  },

  setRightSidePanelWidth (v: number) {
    if (window.store.isMobile) {
      return
    }
    ls.setItem(rightSidebarWidthKey, v)
    window.store._rightPanelWidth = v
  },

  // Persist the pin the same way the left sidebar does (sidebarPinnedKey):
  // pinned is a durable layout preference, not a per-session toggle. It matters
  // more here because pinned and unpinned are visibly different modes — the
  // unpinned panel is an overlay that clears the footer, the pinned one is a
  // full-height dock.
  setRightPanelPinned (v: boolean) {
    ls.setItem(rightPanelPinnedKey, v + '')
    window.store.rightPanelPinned = v
  },

  // The cmd history panel has two homes: the footer popover (the default) and
  // the right side panel. Which one it is in is a durable preference, persisted
  // like the right panel pin — the footer trigger has to keep landing where the
  // user last put the panel, or the choice would only survive until the next
  // reload.
  setCmdHistoryInRightPanel (v: boolean) {
    ls.setItem(cmdHistoryInRightPanelKey, v + '')
    window.store.cmdHistoryInRightPanel = v
  },

  openCmdHistoryPanel () {
    const { store } = window
    store.rightPanelVisible = true
    store.rightPanelTab = 'cmdHistory'
  },

  // Same toggle contract as toggleInfoPanel/toggleAIPanel: while the history
  // lives in the right panel, the footer trigger opens and closes it.
  toggleCmdHistoryPanel () {
    const { store } = window
    if (store.rightPanelVisible && store.rightPanelTab === 'cmdHistory') {
      store.rightPanelVisible = false
      return
    }
    store.openCmdHistoryPanel()
  },

  moveCmdHistoryToRightPanel () {
    const { store } = window
    store.setCmdHistoryInRightPanel(true)
    store.openCmdHistoryPanel()
  },

  // Hand the panel back to the footer popover and open it there: the move has
  // to be visible, otherwise the panel just looks like it vanished.
  moveCmdHistoryToFooter () {
    const { store } = window
    store.setCmdHistoryInRightPanel(false)
    if (store.rightPanelTab === 'cmdHistory') {
      store.rightPanelVisible = false
    }
    const history: { openPopover(): void } | undefined = refsStatic.get('CmdHistory')
    history?.openPopover()
  },

  // The quick command panel has the same two homes as the cmd history one, and
  // the same durable preference: the footer popup (the default) and the right
  // side panel. The footer popup is not a popover but a floating box driven by
  // store.openQuickCommandBar, so "docked" is expressed by the preference alone
  // and the box itself decides which of its two forms to render.
  setQuickCommandsInRightPanel (v: boolean) {
    ls.setItem(quickCommandsInRightPanelKey, v + '')
    window.store.quickCommandsInRightPanel = v
  },

  openQuickCommandsPanel () {
    const { store } = window
    store.rightPanelVisible = true
    store.rightPanelTab = 'quickCommands'
  },

  // Same toggle contract as toggleInfoPanel/toggleAIPanel/toggleCmdHistoryPanel:
  // while the panel lives in the right panel, the footer Q opens and closes it.
  toggleQuickCommandsPanel () {
    const { store } = window
    if (store.rightPanelVisible && store.rightPanelTab === 'quickCommands') {
      store.rightPanelVisible = false
      return
    }
    store.openQuickCommandsPanel()
  },

  moveQuickCommandsToRightPanel () {
    const { store } = window
    store.setQuickCommandsInRightPanel(true)
    // the footer box would otherwise be left floating over a terminal it no
    // longer owns; the pin is deliberately kept, so handing the panel back
    // restores the exact shape it had before
    store.openQuickCommandBar = false
    store.openQuickCommandsPanel()
  },

  // Hand the panel back to the footer and open it there: the move has to be
  // visible, otherwise the panel just looks like it vanished. A pin that was
  // left on while docked brings the box back pinned, which is what the user
  // last asked for.
  moveQuickCommandsToFooter () {
    const { store } = window
    store.setQuickCommandsInRightPanel(false)
    if (store.rightPanelTab === 'quickCommands') {
      store.rightPanelVisible = false
    }
    store.openQuickCommandBar = true
  }
}
