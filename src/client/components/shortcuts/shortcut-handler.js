import {
  getKeyCombo,
  isAltBufferPasteCombo,
  matchesShortcut
} from './terminal-key-combo.js'
import { backspaceSequence, shiftEnterSequence } from '../../common/terminal-key-sequences.js'
import { getShortcutValue, shortcutDefinitions } from './shortcut-utils.js'
import {
  isMacJs
} from '../../common/constants'
import keyControlPressed from '../../common/key-control-pressed.js'

// keys this handler sends itself never reach the terminal's onData, so pass
// them to a quick command recording here
function recordInput (ctx, data) {
  if (window.store.qmRecording && ctx.props?.tab) {
    window.store.recordQuickCommandInput(ctx.props.tab.id, data)
  }
}

function sendInputData (ctx, data) {
  if (!data) return
  if (ctx.attachAddon && ctx.attachAddon._sendData) {
    ctx.attachAddon._sendData(data)
    recordInput(ctx, data)
  }
  // if (!ctx.onData) return
  // if (splitChars) {
  //   for (const ch of data) {
  //     ctx.onData(ch)
  //   }
  //   return
  // }
  // ctx.onData(data)
}

function getSelectionReplaceInfo (term) {
  if (!term || !term.hasSelection()) return null
  if (term.buffer?.active?.type === 'alternate') return null
  const getPos = term.getSelectionPosition?.bind(term)
  if (!getPos) return null
  const pos = getPos()
  if (!pos || !pos.start || !pos.end) return null
  const buffer = term.buffer.active
  const cursorY = buffer.cursorY
  if (pos.start.y !== cursorY || pos.end.y !== cursorY) return null
  const startX = Math.min(pos.start.x, pos.end.x)
  const endX = Math.max(pos.start.x, pos.end.x)
  if (startX === endX) return null
  return {
    startX,
    endX,
    cursorX: buffer.cursorX
  }
}

export function handleTerminalSelectionReplace (event, ctx) {
  if (
    !ctx.term ||
    !ctx.term.hasSelection() ||
    keyControlPressed(event)
  ) {
    return false
  }
  const { key } = event
  const isBackspace = key === 'Backspace'
  const isDelete = key === 'Delete'
  const isPrintable = key && key.length === 1
  if (!isBackspace && !isDelete && !isPrintable) return false

  const info = getSelectionReplaceInfo(ctx.term)
  if (!info) return false

  if (event && event.preventDefault) {
    event.preventDefault()
  }
  if (event && event.stopPropagation) {
    event.stopPropagation()
  }

  const { startX, endX, cursorX } = info
  const move = startX - cursorX
  if (move > 0) {
    sendInputData(ctx, '\x1b[C'.repeat(move))
  } else if (move < 0) {
    sendInputData(ctx, '\x1b[D'.repeat(-move))
  }

  const delCount = endX - startX
  if (delCount > 0) {
    sendInputData(ctx, '\x1b[3~'.repeat(delCount))
  }

  if (isPrintable) {
    sendInputData(ctx, key)
  }

  ctx.term.clearSelection()
  ctx.term.scrollToBottom()
  return true
}

const activeShortcuts = shortcutDefinitions.filter(d => !d.hidden && !(isMacJs && d.skipMac))

function runQuickCommandShortcut (event, combo) {
  const { store } = window
  const command = store.currentQuickCommands.find(d => matchesShortcut(combo, d.shortcut))
  if (!command) return false
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) store.runQuickCommandItem(command.id)
  return true
}

function isInAntdInput () {
  const activeElement = document.activeElement
  return activeElement && activeElement.classList.contains('shortcut-input')
}

export function shortcutExtend (Cls) {
  Cls.prototype.handleKeyboardEvent = function (event) {
    const {
      ctrlKey,
      shiftKey,
      metaKey,
      altKey,
      type,
      key
    } = event
    // xterm also calls this handler for keypress and keyup.
    if (type === 'keypress' || type === 'keyup' || isInAntdInput()) {
      return
    }
    // During IME composition, let xterm handle the event through its
    // CompositionHelper. Intercepting here breaks composition (e.g. first
    // char lost, closing bracket duplicated when typing Chinese inside brackets).
    if (event.isComposing || event.getModifierState?.('AltGraph')) {
      return
    }
    const combo = getKeyCombo(event)
    const normalTerminal = this.term && this.term.buffer.active.type !== 'alternate'
    if (normalTerminal && key === 'c' && ctrlKey && !altKey && !shiftKey && !metaKey) {
      const transfer = [this.zmodemClient, this.trzszClient, this.xmodemClient].find(client => client?.isActive)
      if (transfer) {
        transfer.cancel()
        return false
      }
    }
    if (combo && normalTerminal &&
      this.props.tab.id === window.store.activeTabId && runQuickCommandShortcut(event, combo)) {
      return false
    }

    if (combo && (!this.term || normalTerminal)) {
      const { shortcuts } = this.props.config
      const binding = activeShortcuts.find(d => matchesShortcut(combo, getShortcutValue(d, shortcuts)))
      if (binding) {
        // A quick command saved before numbered tabs were introduced can
        // already own a digit. Let the focused terminal dispatch it as usual.
        if (binding.name === 'app_switchToTab' && !this.term &&
          window.store.currentQuickCommands.some(cmd => matchesShortcut(combo, cmd.shortcut))) return
        const action = this[binding.name.split('_')[1] + 'Shortcut']
        if (action) {
          // Clipboard actions can delegate to the browser or xterm. Editable
          // actions consume their chord before xterm can send it to the shell.
          if (!binding.readonly) {
            event.preventDefault()
            event.stopPropagation()
            action.call(this, event)
            return false
          }
          return action.call(this, event)
        }
      }
    }
    if (!this.term) return

    // Keep configured shortcuts above, but also handle full-screen SSH apps.
    if (combo === 'alt+v' && event.isTrusted && this.isSsh?.() && this.props.tab.enableSftp !== false &&
      window.et.openFileSocket && window.pre.runSync('hasClipboardImage')) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) this.pasteClipboardImage()
      return false
    }

    if (handleTerminalSelectionReplace(event, this)) {
      return false
    }
    if (
      key === 'Backspace' &&
      type === 'keydown' &&
      !altKey &&
      !ctrlKey
    ) {
      const char = backspaceSequence(this.props.config.backspaceMode, shiftKey)
      this.socket.send(char)
      // This shortcut bypasses onData, including the SSH line used to match echoes.
      if (this.isSsh?.()) this.handleInputEvent(char)
      recordInput(this, char)
      this.term.scrollToBottom()
      return false
    } else if (
      key === 'Enter' &&
      type === 'keydown' &&
      shiftKey &&
      !ctrlKey &&
      !altKey &&
      !metaKey
    ) {
      event.preventDefault()
      event.stopPropagation()
      const shiftEnterText = shiftEnterSequence(this.props.config.shiftEnterMode)
      this.socket.send(shiftEnterText)
      recordInput(this, shiftEnterText)
      this.term.scrollToBottom()
      return false
    } else if (!normalTerminal) {
      // A full-screen app (tmux, vim, less) owns the keyboard here, so every
      // shortcut stays out of the way. Paste is the exception: the app has no
      // way to ask for it, and bare Ctrl+V still reaches the app because vim
      // binds it to visual-block mode (#3115).
      if (
        this.pasteShortcut &&
        isAltBufferPasteCombo(
          combo,
          this.getShortcut('terminal_paste'),
          isMacJs
        )
      ) {
        return this.pasteShortcut(event)
      }
      return true
    } else if (
      (key === 'ArrowLeft' || key === 'ArrowRight') &&
      type === 'keydown' &&
      altKey &&
      !ctrlKey &&
      !shiftKey &&
      !metaKey
    ) {
      // Restore xterm 5.5.0 behavior: convert Alt/Option + Left/Right into
      // readline-compatible word-movement sequences.
      // xterm 6.x dropped the platform-specific override in evaluateKeyboardEvent,
      // which now sends CSI modifier sequences (e.g. ESC[1;3D) that old shells
      // do not bind to backward-word / forward-word, causing trailing chars
      // ("D", ";3D") to leak as literal input.
      const seq = key === 'ArrowLeft'
        ? (isMacJs ? '\x1bb' : '\x1b[1;5D')
        : (isMacJs ? '\x1bf' : '\x1b[1;5C')
      sendInputData(this, seq)
      this.term.scrollToBottom()
      return false
    }

    return true
  }
  return Cls
}

export function shortcutDescExtend (Cls) {
  Cls.prototype.getShortcut = function (name) {
    const definition = shortcutDefinitions.find(d => d.name === name)
    return getShortcutValue(definition, this.props.config.shortcuts)
  }
  return Cls
}
