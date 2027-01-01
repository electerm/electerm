import type { TerminalHost } from './index'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import type { IMarker, Terminal } from '@xterm/xterm'
import type { ShortcutEvent } from '../../shortcuts/terminal-key-combo'
import { Input } from 'antd'
import Modal from '../../common/modal'
import { readClipboardAsync, readClipboard, copy } from '../../../common/clipboard.ts'
import createSftp from '../../../common/sftp.ts'
import { inputToCursor, type TypedLine } from '../typed-line.ts'
import message from '../../common/message'
import { isWin, isMac, isMacJs, connectionMap } from '../../../common/constants.ts'
import iconsMap from '../../sys-menu/icons-map.tsx'
import { refsStatic, getSftpRef } from '../../common/ref.ts'
import AIIcon from '../../icons/ai-icon.tsx'
import { isAIDisabled } from '../../../common/ai-feature.ts'
import {
  getRightClickBehavior,
  rightClickBehaviors
} from '../../../common/right-click-behavior.ts'
import {
  isMouseTrackingActive,
  shouldForwardRightClick
} from '../right-click-report.ts'

const e = window.translate

const menuActions = [
  'onCopy', 'onPaste', 'onPasteSelected', 'onSelectAll', 'onSelectTextMode',
  'explainWithAi', 'onClear', 'toggleSearch', 'onSaveTerminalLog', 'onStopRecord',
  'onRecord', 'onResumeView', 'onXmodemSend', 'onXmodemReceive'
] as const

type MenuItem = {
  key: typeof menuActions[number]
  icon: ReactNode
  label: string
  disabled?: boolean
  extra?: string
} | { type: 'divider', key?: never }

// Follow the original input line through scrollback trimming and soft wraps.
// A busy SSH link can still be echoing text typed before the shortcut.
function samePasteLine (term: Terminal, marker: IMarker | null, line: ReturnType<typeof inputToCursor>, typed?: TypedLine) {
  if (!marker) return true // Alternate screen. The application owns the display.
  const current = inputToCursor(term)
  if (!line || !current || marker.isDisposed || marker.line !== current.row) return false
  // The text after the cursor may be a suggestion or a real suffix (e.g.
  // a closing quote). Accept an expected edit in either representation.
  return matchesEcho(line.text.trimEnd(), current.text.trimEnd(), typed) ||
    matchesEcho(line.fullText.trimEnd(), current.fullText.trimEnd(), typed)
}

function matchesEcho (before: string, text: string, typed?: TypedLine) {
  if (text === before) return true
  // Readline owns history and editing shortcuts. When a shell redraws the
  // input, compare the prompt rather than predicting the resulting command.
  if (typed?.promptLength && before.length >= typed.promptLength) {
    const prompt = before.slice(0, typed.promptLength)
    if (text.startsWith(prompt) && !/[:：?]$/u.test(text)) return true
  }
  // Completion can arrive together with the prefix or after a partial echo.
  if (typed?.completionAt && text.startsWith(before)) {
    const prefix = typed.text.slice(0, typed.completionAt)
    const suffix = typed.text.slice(typed.completionAt).trimEnd()
    const pos = text.lastIndexOf(prefix, before.length + 1)
    if (pos >= 0 && (suffix ? text.endsWith(suffix) : pos + prefix.length >= before.length)) return true
  }
  // Match both parts of the edit. A shorter prompt alone isn't a deletion.
  let start = 0
  while (start < text.length && text[start] === before[start]) start++
  let end = text.length
  let oldEnd = before.length
  while (end > start && oldEnd > start && text[end - 1] === before[oldEnd - 1]) {
    end--
    oldEnd--
  }
  const inserted = text.slice(start, end).trim()
  const removed = before.slice(start, oldEnd).trim()
  if (removed && (typed?.eraseFrom == null || start < typed.eraseFrom || removed.length > (typed.erased ?? 0))) return false
  return !inserted || (typed && (typed.text + (typed.tail || '')).includes(inserted))
}

/**
 * The right-click (and long-press) menu plus the clipboard actions behind it.
 * Menu item `key`s are method names, so `onContextMenu` just dispatches.
 */
export const contextMenuMixin = {
  renderContextMenu (): MenuItem[] {
    const { hasSelection, recording } = this.state
    const copyed = true
    const copyShortcut = this.getShortcut('terminal_copy')
    const pasteShortcut = this.getShortcut('terminal_paste')
    const clearShortcut = this.getShortcut('terminal_clear')
    const searchShortcut = this.getShortcut('terminal_search')
    const selectAllShortcut = isMacJs ? 'meta+a' : 'ctrl+shift+a'
    const isSerial = this.props.tab?.type === connectionMap.serial
    const items: MenuItem[] = [
      {
        key: 'onCopy',
        icon: <iconsMap.CopyOutlined />,
        label: e('copy'),
        disabled: !hasSelection,
        extra: copyShortcut
      },
      {
        key: 'onPaste',
        icon: <iconsMap.SwitcherOutlined />,
        label: e('paste'),
        disabled: !copyed,
        extra: pasteShortcut
      },
      {
        key: 'onPasteSelected',
        icon: <iconsMap.SwitcherOutlined />,
        label: e('pasteSelected'),
        disabled: !hasSelection
      },
      {
        key: 'onSelectAll',
        icon: <iconsMap.CheckSquareOutlined />,
        label: e('selectall'),
        extra: selectAllShortcut
      }
    ]
    // Touch only: offer the overlay where the OS supplies selection handles.
    if (this.isTouchMode()) {
      items.push({
        key: 'onSelectTextMode',
        icon: <iconsMap.SelectOutlined />,
        label: e('selectText')
      })
    }
    if (!isAIDisabled()) {
      items.push({
        key: 'explainWithAi',
        icon: <AIIcon />,
        label: e('explainWithAi'),
        disabled: !hasSelection
      })
    }
    items.push(
      {
        key: 'onClear',
        icon: <iconsMap.ReloadOutlined />,
        label: e('clear'),
        extra: clearShortcut
      },
      {
        key: 'toggleSearch',
        icon: <iconsMap.SearchOutlined />,
        label: e('search'),
        extra: searchShortcut
      },
      {
        key: 'onSaveTerminalLog',
        icon: <iconsMap.SaveOutlined />,
        label: e('saveTerminalLogToFile')
      },
      {
        key: recording ? 'onStopRecord' : 'onRecord',
        disabled: !recording && (!this.pid || this.state.sessionStopped),
        icon: recording ? <iconsMap.StopOutlined /> : <iconsMap.PlayCircleFilled />,
        label: e(recording ? 'stopRecord' : 'record')
      }
    )
    if (this.state.viewPaused) {
      return [
        { key: 'onResumeView', icon: <iconsMap.PlayCircleFilled />, label: e('resume') },
        ...items.filter(item => item.key && ['onCopy', 'onSelectAll', 'onSelectTextMode'].includes(item.key))
      ]
    }
    if (isSerial) {
      items.push(
        {
          type: 'divider'
        },
        {
          key: 'onXmodemSend',
          icon: <iconsMap.CloudUploadOutlined />,
          label: 'XMODEM Send'
        },
        {
          key: 'onXmodemReceive',
          icon: <iconsMap.CloudDownloadOutlined />,
          label: 'XMODEM Receive'
        }
      )
    }
    return items
  },

  onContextMenu ({ key }: { key: string }) {
    const action = menuActions.find(name => name === key)
    if (action) this[action]()
  },

  onContextMenuInner (e: ReactMouseEvent) {
    const behavior = getRightClickBehavior(this.props.config)
    if (behavior === rightClickBehaviors.passthrough) {
      // leave the event alone: xterm may report it to the running program,
      // and the OS still gets its own right click
      return
    }
    e.preventDefault()
    if (this.state.loading) {
      return
    }
    if (behavior !== rightClickBehaviors.paste || this.state.viewPaused) return
    return this.onPaste()
  },

  /**
   * Stop a right click that electerm is going to act on from also reaching the
   * program in the terminal - see ../right-click-report.ts for why one click
   * must have one owner (vim's `'mousemodel'` turns a forwarded right click
   * into a visual selection, and on Linux the release is lost on top of that).
   *
   * Registered in the capture phase on the terminal's own container: that is
   * the only place left to stop the event, because xterm's `mousedown` listener
   * sits on the element inside it and encodes the report.
   */
  onRightMouseDownCapture (e: MouseEvent) {
    if (e.button !== 2 || !this.term) {
      return
    }
    if (shouldForwardRightClick({
      config: this.props.config,
      mouseTrackingActive: isMouseTrackingActive(this.term),
      altKey: e.altKey
    })) {
      return
    }
    e.stopPropagation()
    // xterm's own mousedown handler is also what focuses the terminal, and it
    // no longer runs.
    this.term.focus()
  },

  attachRightClickGuard () {
    const el = this.domRef?.current
    el?.addEventListener('mousedown', this.onRightMouseDownCapture, true)
  },

  detachRightClickGuard () {
    const el = this.domRef?.current
    el?.removeEventListener('mousedown', this.onRightMouseDownCapture, true)
  },

  onSelection () {
    if (
      !this.props.config.copyWhenSelect ||
      window.store.onOperation
    ) {
      return false
    }
    // While a touch drag is still building the selection we copy once on
    // release instead — otherwise every cell the finger crosses would write
    // the clipboard and raise a toast.
    if (this.dragSelect) {
      return false
    }
    this.copySelectionToClipboard()
    return undefined
  },

  copySelectionToClipboard () {
    this.copyToClipboard(this.getVisibleTerminal()?.getSelection())
  },

  /**
   * Shared clipboard write. Lives here rather than in term-touch.ts so that
   * the touch module keeps clear of the clipboard/UI plumbing (it is loaded
   * directly by a node:test unit spec), and so every copy raises the same
   * `copied` toast.
   */
  copyToClipboard (txt?: string) {
    if (txt) {
      copy(txt)
    }
  },

  onCopy () {
    this.copySelectionToClipboard()
    this.getVisibleTerminal()?.focus()
  },

  onSelectAll () {
    this.getVisibleTerminal()?.selectAll()
  },

  confirmLargePaste (text?: string | null) {
    if (this.props.config.disableConfirmForLargeClipboardContent) {
      return false
    }
    // Shortcuts must decide synchronously whether to prevent the native paste.
    let draft = text ?? readClipboard() ?? ''
    if (draft.length <= 500) {
      return false
    }

    Modal.confirm({
      title: e('paste'),
      nativeDialog: true,
      content: (
        <Input.TextArea
          aria-label={e('paste')}
          rows={10}
          defaultValue={draft}
          onChange={event => { draft = event.target.value }}
          spellCheck={false}
          autoCorrect='off'
          autoCapitalize='off'
        />
      ),
      okText: e('ok'),
      cancelText: e('cancel'),
      // Wait for the native dialog to close before restoring terminal focus.
      onOk: () => queueMicrotask(() => this.pasteText(draft))
    })
    return true
  },

  async onPaste () {
    const text = await readClipboardAsync()
    if (!this.confirmLargePaste(text)) {
      this.pasteText(text)
    }
  },

  pasteText (selected: string | null) {
    if (!this.term) return
    if (selected && isWin && this.isRemote()) {
      selected = selected.replace(/\r\n/g, '\n')
    }
    if (selected) this.term.paste(selected)
    this.term.focus()
  },

  async pasteClipboardImage () {
    const { socket, term, attachAddon, typedLine, sessionEndpoint, pid, port } = this
    if (!pid || !socket || !term || !this.cmdAddon) return
    const terminalPort = socket.port
    const current = () => !this.onClose && this.socket === socket &&
      socket.readyState === WebSocket.OPEN && this.term === term
    // Reattachment keeps the socket OPEN but drops input. Never replay a
    // delayed paste on the replacement port, which may have a new prompt.
    const connected = () => current() && socket.attached && socket.port === terminalPort
    if (!connected() || !attachAddon || this.invalidateImagePaste) return
    // Without shell integration, a prompt change may only be visible as
    // a different input line. Alternate-screen apps repaint continuously.
    const line = inputToCursor(term)
    // A full scrollback buffer reuses the last row number on every newline.
    const marker = line && term.registerMarker(line.offset)
    // A full-screen app can exit or the shell can draw a new prompt
    // without the user typing anything during the upload.
    let changed = false
    this.invalidateImagePaste = () => { changed = true }
    // Some keys (Shift+F3) look like terminal reports on the wire.
    const keypress = term.onKey(this.invalidateImagePaste)
    const bufferChange = term.buffer.onBufferChange(this.invalidateImagePaste)
    const unsubscribePrompt = this.cmdAddon.onPrompt(this.invalidateImagePaste)
    let temporary: Awaited<ReturnType<typeof createSftp>> | undefined
    try {
      const png = await window.pre.runGlobalAsync('readClipboardPng')
      if (typeof png !== 'string' || !png || !connected()) return
      // A shell and its file pane can already occupy every SSH session slot.
      // Only borrow a client belonging to this exact connection.
      const pane = getSftpRef(pid)
      const client = pane && pane.sessionEndpoint === sessionEndpoint
        ? pane.sftp || await pane.connection
        : undefined
      if (!connected()) return
      let path = client?.ws.connected ? await client.uploadClipboardImage(png) : null
      if (path === null && connected()) {
        temporary = await createSftp(pid, 'sftp', port, sessionEndpoint)
        await temporary.connect({ terminalId: pid, readyTimeout: this.props.config.sshReadyTimeout, requireSftp: true })
        if (!connected()) return
        path = await temporary.uploadClipboardImage(png)
      }
      // Parse already-received PTY output before checking for prompt changes.
      if (connected() && !changed) await new Promise<void>(attachAddon._drainOutput)
      if (!current()) return
      if (!path) throw new Error('SFTP channel unavailable')
      if (!connected() || changed || !samePasteLine(term, marker, line, typedLine)) {
        message.warning(`Image uploaded to ${path}. The terminal changed before paste.`)
        return
      }
      // Only this host has the file. Preserve bracketed paste without
      // broadcasting the path to other panes or recording a quick command.
      this.sendingBatchInput = true
      try {
        term.paste(path)
        // The keepalive guard cannot infer the length of a bracketed paste
        // without echo. Plain pastes already count each character in onData.
        if (term.modes.bracketedPasteMode && !term.options.ignoreBracketedPasteMode) {
          attachAddon._trackPendingInput(path)
        }
        // Batch input skips onData. Keep EOF detection in sync with the line.
        this.handleInputEvent(path)
      } finally {
        this.sendingBatchInput = false
      }
    } catch (err) {
      if (current()) message.error('Image paste failed: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      marker?.dispose()
      keypress.dispose()
      bufferChange.dispose()
      unsubscribePrompt()
      this.invalidateImagePaste = null
      await temporary?.destroy()
    }
  },

  onPasteSelected () {
    if (!this.term) return
    const selected = this.term.getSelection()
    if (selected) {
      this.term.paste(selected)
    }
    this.term.focus()
  },

  onClear () {
    if (!this.term) return
    const search = window.store.termSearchOpen && window.store.termSearch && this.searchAddon
    if (search) search.clearDecorations()
    this.term.clear()
    this.term.focus()
    if (search) {
      search._lineCache.clear()
      this.timers.clearSearchTimer = setTimeout(() => {
        refsStatic.get('term-search')?.next()
      }, 100)
    }
  },

  onXmodemSend () {
    if (this.xmodemClient) {
      this.xmodemClient.initiateSend()
    }
    this.term?.focus()
  },

  onXmodemReceive () {
    if (this.xmodemClient) {
      this.xmodemClient.initiateReceive()
    }
    this.term?.focus()
  },

  explainWithAi () {
    if (!this.term) return
    window.store.explainWithAi(
      this.term.getSelection()
    )
  },

  // ---- shortcut handlers, dispatched by handleKeyboardEvent ----
  clearShortcut (e: ShortcutEvent) {
    e.stopPropagation()
    this.onClear()
  },

  // selectAllShortcut = (e) => {
  //   e.stopPropagation()
  //   this.term.selectAll()
  // }

  copyShortcut (e: ShortcutEvent) {
    const sel = this.term?.getSelection()
    if (!sel) return
    e.stopPropagation()
    this.copySelectionToClipboard()
    return false
  },

  pasteSelectedShortcut (e: ShortcutEvent) {
    e.preventDefault()
    e.stopPropagation()
    this.onPasteSelected()
    return false
  },

  searchShortcut (e: ShortcutEvent) {
    e.stopPropagation()
    this.toggleSearch()
  },

  pasteShortcut (e: ShortcutEvent) {
    if (!window.et.isWebApp && this.confirmLargePaste()) {
      e.preventDefault()
      e.stopPropagation()
      return false
    }
    if (isMac) {
      return true
    }
    if (!this.isRemote()) {
      return true
    }
    // Remote: returning false lets the browser paste into xterm's textarea, so
    // bracketed paste and the clipboard stay in xterm's hands. In the alternate
    // buffer this is only reached for an explicit variant such as Ctrl+Shift+V
    // — bare Ctrl+V belongs to the full-screen app (see isAltBufferPasteCombo).
    return false
  },

  showNormalBufferShortcut (e: ShortcutEvent) {
    e.preventDefault()
    e.stopPropagation()
    this.openNormalBuffer()
    return false
  }
} satisfies ThisType<TerminalHost>
