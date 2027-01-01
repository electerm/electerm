/**
 * session tabs component
 * @param {array} props.tabs {id, title}
 */

import React from 'react'
import { autoRun } from 'manate'
import { shortcutHandlers } from './shortcut-handler.js'
import { TabSwitcher } from './tab-switcher.js'
import { getKeyCombo } from './terminal-key-combo.js'
import { debounce, throttle } from 'lodash-es'
import { splitConfig } from '../../common/constants'
import { refsStatic, getTerminalRef, getSftpRef, getTabBarRef } from '../common/ref'
import keyControlPressed from '../../common/key-control-pressed'
import keyPressed from '../../common/key-pressed'

function isInputActive () {
  const activeElement = document.activeElement
  return activeElement && (
    activeElement.tagName === 'INPUT' ||
    activeElement.tagName === 'TEXTAREA' ||
    activeElement.isContentEditable
  )
}

// Keep both existing sequential delays together so switching modes can
// cancel pending steps before they interrupt a live MRU cycle.
function sequentialShortcut (direction) {
  const select = debounce(() => window.store.clickBioTab(direction), 100)
  const step = throttle(select, 500)
  return {
    step,
    cancel () {
      step.cancel()
      select.cancel()
    }
  }
}

class ShortcutControl extends React.PureComponent {
  handleKeyboardEvent = shortcutHandlers.handleKeyboardEvent

  tabSwitcher = new TabSwitcher()

  componentDidMount () {
    this.tabWatch = autoRun(() => {
      if (window.store._config.tabSwitchingOrder === 'mru') this.cancelSequentialTabs()
      this.tabSwitcher.sync(window.store)
    })
    this.tabWatch.start()
    window.addEventListener('blur', this.finishTabSwitch)
    document.addEventListener('focusin', this.onFocusIn, true)
    document.addEventListener('keyup', this.onKeyUp, true)
    document.addEventListener('keydown', this.onEvent, true)
    document.addEventListener('mousedown', this.onMouseDown)
    document.addEventListener('wheel', this.onTerminalWheel, { capture: true, passive: false })
    document.addEventListener('wheel', this.onWheel, { passive: false })
  }

  componentWillUnmount () {
    this.tabWatch.stop()
    this.cancelSequentialTabs()
    window.removeEventListener('blur', this.finishTabSwitch)
    document.removeEventListener('focusin', this.onFocusIn, true)
    document.removeEventListener('keyup', this.onKeyUp, true)
    document.removeEventListener('keydown', this.onEvent, true)
    document.removeEventListener('mousedown', this.onMouseDown)
    document.removeEventListener('wheel', this.onTerminalWheel, true)
    document.removeEventListener('wheel', this.onWheel)
  }

  finishTabSwitch = () => this.tabSwitcher.finish()

  onFocusIn = e => {
    if (!this.tabSwitcher.cycle) return
    // A live preview can focus the newly visible terminal. Moving focus
    // within that session or into another part of the UI ends traversal.
    const session = e.target.closest('.session-current')
    if (!session || session.contains(e.relatedTarget)) this.finishTabSwitch()
  }

  onKeyUp = e => this.tabSwitcher.keyUp(e)

  onMouseDown = e => {
    this.finishTabSwitch()
    this.handleKeyboardEvent(e)
  }

  onTerminalWheel = e => {
    if (!getKeyCombo(e)) return
    const terminal = getTerminalRef(window.store.activeTabId)
    const term = terminal?.term
    if (!term?.element?.contains(e.target) || term.buffer.active.type === 'alternate') return
    // These protocols report wheel movement to the running program, even in
    // the normal buffer. X10 reports button presses only.
    if (['vt200', 'drag', 'any'].includes(term.modes.mouseTrackingMode)) return
    terminal.handleKeyboardEvent(e)
    if (!e.cancelBubble) this.handleKeyboardEvent(e)
  }

  onWheel = e => {
    // Remote desktops and terminal mouse reporting can claim the wheel at the target.
    if (!e.defaultPrevented) this.handleKeyboardEvent(e)
  }

  onEvent = (e) => {
    if (e.isComposing || e.getModifierState?.('AltGraph')) return
    // This capture listener runs before the dialog can stop propagation.
    // In split view a focused dialog button would also trigger SFTP actions.
    if (e.target.closest?.('dialog.custom-modal-wrap')) return
    this.handleKeyboardEvent(e)
    if (!e.cancelBubble) this.handleSftpKeyboardEvent(e)
  }

  getActiveSftp = () => {
    const { activeTabId } = window.store
    if (!activeTabId) return null
    const ref = getSftpRef(activeTabId)
    if (!ref || !ref.isActive()) return null
    return ref
  }

  // SFTP shortcuts handler
  handleSftpKeyboardEvent = (e) => {
    const activeSftp = this.getActiveSftp()
    if (!activeSftp || activeSftp.onDelete || isInputActive() ||
      e.target.closest?.('.drag-handle, .sftp-title button, .sftp-panel-title button, .transfer-footer, .transfer-list-card')) {
      return
    }

    if (activeSftp.handleTypeToFilter(e)) {
      return
    }
    const type = activeSftp.getShortcutTarget()
    if (activeSftp.movingSelection && (
      keyPressed(e, 'delete') || keyPressed(e, 'enter') ||
      (keyControlPressed(e) && (keyPressed(e, 'keyC') || keyPressed(e, 'keyX')))
    )) {
      e.stopPropagation()
      e.preventDefault()
      return
    }
    if (keyControlPressed(e) && keyPressed(e, 'keyA')) {
      e.stopPropagation()
      activeSftp.selectAll(type, e)
    } else if (keyPressed(e, 'arrowdown')) {
      e.preventDefault()
      e.stopPropagation()
      activeSftp.selectNext(type)
    } else if (keyPressed(e, 'arrowup')) {
      e.preventDefault()
      e.stopPropagation()
      activeSftp.selectPrev(type)
    } else if (keyPressed(e, 'delete') && !activeSftp.editingFile) {
      e.stopPropagation()
      activeSftp.delFiles(type)
    } else if (keyPressed(e, 'enter') && !activeSftp.onDelete) {
      e.stopPropagation()
      activeSftp.enter(type, e)
    } else if (keyControlPressed(e) && keyPressed(e, 'keyC')) {
      e.stopPropagation()
      activeSftp.doCopy(type, e)
    } else if (keyControlPressed(e) && keyPressed(e, 'keyX')) {
      e.stopPropagation()
      activeSftp.doCut(type, e)
    } else if (keyControlPressed(e) && keyPressed(e, 'keyV')) {
      e.stopPropagation()
      activeSftp.doPaste(type, e)
    } else if (keyPressed(e, 'f5')) {
      e.stopPropagation()
      activeSftp.onGoto(type)
    }
  }

  searchShortcut = e => {
    e.stopPropagation()
    this.finishTabSwitch()
    if (window.store.inActiveFileManager) {
      this.getActiveSftp()?.focusFilter()
      return
    }
    this.toggleTerminalSearch()
  }

  toggleTerminalSearch = throttle(() => {
    refsStatic.get('term-search')?.toggleSearch()
  }, 500)

  closeCurrentTabShortcut = throttle((e) => {
    e.stopPropagation()
    const { activeTabId } = window.store
    if (activeTabId) {
      window.store.closeTab(activeTabId)
    }
  }, 500)

  mouseWheelDownCloseTabShortcut = throttle((e) => {
    e.stopPropagation()

    // Check if the event target is within a .tab element
    const tabElement = e.target.closest('.tab')
    if (tabElement) {
      const tabId = tabElement.getAttribute('data-id')
      if (tabId) {
        window.store.closeTab(tabId)
      }
    }
  }, 500)

  reloadCurrentTabShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.reloadTab()
  }, 500)

  reloadAllShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.reloadAllTabs()
  }, 500)

  cloneToNextLayoutShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.cloneToNextLayout()
  }, 500)

  duplicateTabShortcut = throttle((e) => {
    e.stopPropagation()
    const { activeTabId } = window.store
    if (activeTabId) {
      window.store.duplicateTab(activeTabId)
    }
  }, 500)

  stopQuickCommandShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.stopQuickCommand()
  }, 500)

  prevTabShortcut = e => this.switchTab(-1, e)
  nextTabShortcut = e => this.switchTab(1, e)

  prevSequentialTab = sequentialShortcut(-1)
  nextSequentialTab = sequentialShortcut(1)

  cancelSequentialTabs () {
    this.prevSequentialTab.cancel()
    this.nextSequentialTab.cancel()
  }

  switchTab = (direction, e) => {
    const { store } = window
    if (store._config.tabSwitchingOrder === 'mru') {
      this.tabSwitcher.step(store, direction, e)
    } else if (direction === 1) {
      this.nextSequentialTab.step()
    } else {
      this.prevSequentialTab.step()
    }
  }

  switchToTabShortcut = e => {
    const { store } = window
    let index = Number(e.code.slice(5)) - 1
    for (let batch = 0; batch < splitConfig[store.layout].children; batch++) {
      const tabs = getTabBarRef(batch)?.getSortedTabs() || []
      const tab = tabs[index]
      if (tab) return store.clickTab(tab.id, batch)
      index -= tabs.length
    }
  }

  newBookmarkShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.onNewSsh()
  }, 500)

  newTabShortcut = throttle((e) => {
    e.stopPropagation()
    if (window.store.hasNodePty) {
      window.store.addTab()
    } else {
      window.store.onNewSsh()
    }
  }, 500)

  toggleAddBtnShortcut = throttle((e) => {
    e.stopPropagation()
    const { currentLayoutBatch } = window.store
    // Find the add button for the active layout (batch)
    const addBtnElement = document.querySelector(`.v${currentLayoutBatch + 1} .tabs-add-btn`)
    if (addBtnElement) {
      addBtnElement.click()
    }
  }, 500)

  togglefullscreenShortcut = throttle((e) => {
    e.stopPropagation()
    if (window.store.fullscreen) {
      window.store.toggleSessFullscreen(false)
    } else {
      window.store.toggleSessFullscreen(true)
    }
  }, 500)

  zoominShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.zoom(0.25, true)
  }, 1000)

  zoomoutShortcut = throttle((e) => {
    e.stopPropagation()
    window.store.zoom(-0.25, true)
  }, 1000)

  zoominTerminalShortcut = throttle((event) => {
    if (window.store.inActiveTerminal) {
      window.store.zoomTerminal(event.wheelDeltaY || 120)
    } else {
      const plus = 0.2
      window.store.zoom(plus, true)
    }
  }, 1000)

  zoomoutTerminalShortcut = throttle((event) => {
    if (window.store.inActiveTerminal) {
      window.store.zoomTerminal(event.wheelDeltaY || -120)
    } else {
      const plus = -0.2
      window.store.zoom(plus, true)
    }
  }, 1000)

  clickSftpIcon = () => {
    const icon = document.querySelector('.session-current .sftp-follow-ssh-icon')
    if (!icon) return
    icon.click()
  }

  syncSftpPathShortcut = throttle((e) => {
    e.stopPropagation()
    const { activeTabId } = window.store
    if (!activeTabId) return
    // Get the SFTP component which can sync the path
    const sftp = getSftpRef(activeTabId)
    if (!sftp) return
    this.clickSftpIcon()
    // Wait for the path to be synced
    setTimeout(() => {
      this.clickSftpIcon()
      sftp.updateCwd()
    }, 100)
  }, 1000)

  render () {
    return null
  }
}

export default ShortcutControl
