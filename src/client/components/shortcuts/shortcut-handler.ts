import {
  getKeyCombo,
  isAltBufferPasteCombo,
  matchesShortcut,
  type ShortcutEvent
} from './terminal-key-combo.ts'
import { backspaceSequence, shiftEnterSequence } from '../../common/terminal-key-sequences.ts'
import { getShortcutByName, getShortcutValue, shortcutDefinitions } from './shortcut-utils.ts'
import { isMacJs } from '../../common/platform.ts'
import keyControlPressed from '../../common/key-control-pressed.ts'
import type { Terminal } from '@xterm/xterm'
import type { StoreTab } from '../../store/init-state'
import type { StoreConfig } from '../../types/platform'
import type { ShortcutName } from './shortcuts-defaults'

interface ShortcutProps {
  config: Partial<StoreConfig>
}

interface TransferClient {
  isActive: boolean
  cancel(): void
}

interface TerminalContext {
  props: ShortcutProps & { tab: Pick<StoreTab, 'id' | 'enableSftp'> }
  term: Pick<Terminal, 'buffer' | 'getSelectionPosition' | 'hasSelection' | 'clearSelection' | 'scrollToBottom'>
  attachAddon?: { _sendData(data: string): void } | null
  socket: { send(data: string): void }
  zmodemClient?: TransferClient
  trzszClient?: TransferClient
  xmodemClient?: TransferClient
  getShortcut(name: ShortcutName): string
  isSsh?(): boolean
  handleInputEvent(data: string): void
  pasteClipboardImage(): void
}

// Document and terminal listeners implement different subsets of the actions.
type ActionName = ShortcutName extends `${string}_${infer Action}` ? `${Action}Shortcut` : never
type ShortcutActions = Partial<Record<ActionName, (event: ShortcutEvent) => boolean | void>>
type ShortcutContext = ShortcutActions & (TerminalContext | { props: ShortcutProps, term?: never })
type SelectionContext = Pick<TerminalContext, 'props' | 'term' | 'attachAddon'>

// keys this handler sends itself never reach the terminal's onData, so pass
// them to a quick command recording here
function recordInput (ctx: SelectionContext, data: string) {
  if (window.store.qmRecording && ctx.props?.tab) {
    window.store.recordQuickCommandInput(ctx.props.tab.id, data)
  }
}

function sendInputData (ctx: SelectionContext, data: string) {
  if (!data) return
  if (ctx.attachAddon && ctx.attachAddon._sendData) {
    ctx.attachAddon._sendData(data)
    recordInput(ctx, data)
  }
}

function getSelectionReplaceInfo (term: SelectionContext['term']) {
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

export function handleTerminalSelectionReplace (event: globalThis.KeyboardEvent, ctx: SelectionContext) {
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

function runQuickCommandShortcut (event: ShortcutEvent, combo: string) {
  const { store } = window
  const command = store.currentQuickCommands.find(d => matchesShortcut(combo, d.shortcut))
  if (!command) return false
  event.preventDefault()
  event.stopPropagation()
  if (!('repeat' in event && event.repeat)) store.runQuickCommandItem(command.id)
  return true
}

function isInAntdInput () {
  const activeElement = document.activeElement
  return activeElement && activeElement.classList.contains('shortcut-input')
}

export const shortcutHandlers = {
  handleKeyboardEvent (this: ShortcutContext, event: ShortcutEvent): boolean | void {
    const {
      ctrlKey,
      shiftKey,
      metaKey,
      altKey,
      type
    } = event
    const key = 'key' in event ? event.key : undefined
    // xterm also calls this handler for keypress and keyup.
    if (type === 'keypress' || type === 'keyup' || isInAntdInput()) {
      return
    }
    // During IME composition, let xterm handle the event through its
    // CompositionHelper. Intercepting here breaks composition (e.g. first
    // char lost, closing bracket duplicated when typing Chinese inside brackets).
    if (('isComposing' in event && event.isComposing) || event.getModifierState?.('AltGraph')) {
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
        const action = this[`${binding.name.split('_')[1]}Shortcut` as ActionName]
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
      if (!('repeat' in event && event.repeat)) this.pasteClipboardImage()
      return false
    }

    if ('key' in event && handleTerminalSelectionReplace(event, this)) {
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
      sendInputData(this, shiftEnterSequence(this.props.config.shiftEnterMode))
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
  },

  getShortcut (this: { props: ShortcutProps }, name: ShortcutName) {
    return getShortcutByName(name, this.props.config.shortcuts)
  }
}
