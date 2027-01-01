import type { TerminalHost } from './index'
import type TerminalCmdSuggestions from '../terminal-command-dropdown'
import { debounce } from 'lodash-es'
import { refsStatic } from '../../common/ref.ts'
import {
  emptyTypedLine,
  echoedLength,
  inputToCursor,
  applyTypedInput,
  isExitCommandLine
} from '../typed-line.ts'

/**
 * How long a submitted exit/logout line still explains the connection going
 * away.
 *
 * The typed line alone can not prove the session ended: `exit` also leaves a
 * shell nested inside the session - `su`, `bash`, `tmux`, a second ssh, a
 * `psql`/`python` REPL - while the connection stays up. The latch used to
 * survive that, so the next unrelated close (server idle timeout, a network
 * blip minutes later) closed the tab on the spot: no "session stopped"
 * notice, no auto reconnect, scrollback gone (#4629). An `exit` at the
 * outermost shell kills the pty right away, so the honest window is short.
 */
export const exitCloseWindow = 5000

/**
 * Command suggestions: reading the current input straight from the terminal
 * buffer, positioning the dropdown at the cursor, and the password prompt
 * variant triggered by the shell integration OSC sequences.
 */
export const suggestionsMixin = {
  getCursorPosition () {
    if (!this.term) return null

    // Get the active buffer and cursor position
    const buffer = this.term.buffer.active
    const cursorRow = buffer.cursorY
    const cursorCol = buffer.cursorX

    // Get dimensions from term element
    const termElement = this.term.element
    if (!termElement) return null

    // Get the exact position of the terminal element
    const termRect = termElement.getBoundingClientRect()

    // Calculate cell dimensions
    const cellWidth = termRect.width / this.term.cols
    const cellHeight = termRect.height / this.term.rows

    // Calculate absolute position relative to terminal element
    const left = Math.floor(termRect.left + (cursorCol * cellWidth))
    const top = Math.floor(termRect.top + ((cursorRow + 1) * cellHeight))

    return {
      cellWidth,
      cellHeight,
      left,
      top
    }
  },

  canShowSuggestions () {
    return this.props.config.showCmdSuggestions && this.props.tab.id === this.props.activeTabId
  },

  closeSuggestions () {
    if (this.props.tab.id !== this.props.activeTabId) return
    refsStatic
      .get('terminal-suggestions')
      ?.closeSuggestions()
  },

  openSuggestions (cursorPos: Parameters<TerminalCmdSuggestions['openSuggestions']>[0], data: string) {
    refsStatic
      .get('terminal-suggestions')
      ?.openSuggestions(cursorPos, data)
  },

  /**
   * Read current input directly from terminal buffer
   * This is more reliable than tracking character-by-character
   */
  getCurrentInput () {
    if (!this.term) return ''

    const buffer = this.term.buffer.active
    const cursorY = buffer.cursorY
    const cursorX = buffer.cursorX

    // Get the current line from buffer (baseY + cursorY gives absolute position)
    const absoluteY = buffer.baseY + cursorY
    const line = buffer.getLine(absoluteY)
    if (!line) return ''

    // Get text from start of line up to cursor position
    const lineText = line.translateToString(true, 0, cursorX)

    // Try to extract command after prompt
    // Common prompt endings with trailing space
    const promptEndings = ['$ ', '# ', '> ', '% ', '] ', ') ']

    let commandStart = 0
    for (const ending of promptEndings) {
      const idx = lineText.lastIndexOf(ending)
      if (idx !== -1 && idx + ending.length > commandStart) {
        commandStart = idx + ending.length
      }
    }

    return lineText.slice(commandStart)
  },

  setCurrentInput (value: string) {
    this.currentInput = value
  },

  /**
   * Arm or clear the "the user ended this session" latch.
   */
  setUserTypeExit (value: boolean) {
    this.userTypeExit = !!value
    this.userTypeExitAt = value ? Date.now() : 0
  },

  /**
   * The shell drew a fresh prompt, so nothing exited - an earlier `exit` only
   * left a nested shell. Clears the latch so the next real disconnect keeps
   * the tab (see `exitCloseWindow`).
   */
  clearUserTypeExit () {
    this.setUserTypeExit(false)
  },

  /**
   * Whether a socket close right now is explained by the user typing
   * exit/logout. Anything later is a plain disconnect.
   * @returns {boolean}
   */
  isUserTypeExit () {
    return this.userTypeExit === true && this.userTypeExitAt !== undefined &&
      Date.now() - this.userTypeExitAt <= exitCloseWindow
  },

  /**
   * Drop the composed line: a new session starts empty.
   */
  resetTypedLine () {
    this.typedLine = emptyTypedLine()
  },

  /**
   * Track the composed line from the keystrokes and remember whether the
   * submitted one ends the session. History still reads the rendered buffer
   * (`getCurrentInput`), which needs a prompt it can recognise.
   */
  handleInputEvent (d: string) {
    // History and completion are rendered by the shell. Pick up their
    // result at the next edit without trusting it as a typed exit command.
    let line = this.typedLine || emptyTypedLine()
    if (line.history || line.completionAt) {
      const text = this.getCurrentInput()
      if (line.history || (text.startsWith(line.text) && text.length > line.text.length)) {
        line = { text, trusted: false, shellEdit: true, promptLength: line.promptLength }
      }
    }
    // Ctrl+D on an empty line is EOF, which ends the shell like `exit`. Typed
    // anywhere else it is delete-char, so only an empty line counts.
    if (d === '\x04') {
      this.setUserTypeExit(line.trusted === true && !line.tail && !line.text.trim())
      if (!line.tail) return
    }
    // Handle Enter - add command to history
    if (d === '\r' || d === '\n') {
      const currentCmd = this.getCurrentInput()
      if (currentCmd && currentCmd.trim() && this.shouldUseManualHistory()) {
        window.store.addCmdHistory(currentCmd.trim())
      }
      // The submitted line, taken from the keystrokes themselves: the rendered
      // row can not be parsed on network gear (see `typed-line.ts`), and the
      // device's own wording is not evidence either. Recomputed on every
      // submitted line rather than only ever set: an `exit` that did not
      // actually end the session must not silence the next real disconnect.
      this.setUserTypeExit(isExitCommandLine(line))
      this.resetTypedLine()
      this.closeSuggestions()
      return
    }
    const trackEcho = !!this.isSsh?.()
    this.typedLine = applyTypedInput(line, d, trackEcho)
    // A two-byte Meta chord can edit a word. Longer escape sequences
    // include automatic terminal reports, which are not editing requests.
    if (trackEcho && (this.typedLine.history || (d.length === 2 && d[0] === '\x1b') || d === '\t')) {
      this.typedLine.shellEdit = true
    }
    if (this.typedLine.shellEdit && this.typedLine.promptLength == null) {
      const shown = inputToCursor(this.term)?.text || ''
      const n = echoedLength(shown, line.text)
      this.typedLine.promptLength = line.promptLength ?? shown.slice(0, shown.length - n).trimEnd().length
    }
    // A delayed deletion can remove typed input, never the prompt preceding
    // it. Keep only its boundary, so no erased text needs to be retained.
    if (trackEcho && (this.typedLine.erased || 0) > (line.erased || 0)) {
      const shown = inputToCursor(this.term)
      if (!shown) return
      // A forward deletion may start at Home, with the entire input after
      // the caret. Fall back to the prefix for a shell autosuggestion.
      const full = echoedLength(shown.fullText, line.text + (line.tail || ''))
      const n = full || echoedLength(shown.text, line.text)
      if (n) {
        const start = (full ? shown.fullText : shown.text).slice(0, -n).trimEnd().length
        this.typedLine.eraseFrom = Math.min(line.eraseFrom ?? start, start)
      }
    }
  },

  onData (d: string) {
    // This listener runs before the attach addon. A key rejected during
    // handoff cannot submit a draft, record history or arm exit detection.
    if (this.sendingBatchInput || this.socket?.moving || this.resumingMove) return
    this.handleInputEvent(d)
    if (window.store.qmRecording) {
      window.store.recordQuickCommandInput(this.props.tab.id, d)
    }
    // Skip normal suggestion logic when in password mode
    const suggestions = refsStatic.get('terminal-suggestions')
    if (suggestions?.state?.passwordMode) {
      if (d === '\r' || d === '\n') {
        this.closeSuggestions()
      }
      return
    }
    if (this.canShowSuggestions()) {
      if (d === '\r' || d === '\n') {
        this.closeSuggestions()
        return
      }
      // Debounce the suggestion opening to avoid expensive work
      // (buffer read + getBoundingClientRect + React re-render) on every keystroke
      this._debouncedOpenSuggestions()
    } else {
      this.closeSuggestions()
    }
  },

  /**
   * Called by AttachAddonCustom after data is written to the terminal buffer.
   * This fires after server echo arrives, so getCurrentInput() reflects the
   * latest state. We trigger a debounced suggestion refresh so the dropdown
   * updates correctly after backspace, delete, and other edits that rely on
   * server-side echo to update the buffer.
   */
  onTerminalWrite () {
    if (!this.canShowSuggestions()) {
      return
    }
    const suggestions = refsStatic.get('terminal-suggestions')
    if (suggestions?.state?.showSuggestions && !suggestions?.state?.passwordMode) {
      this._debouncedOpenSuggestions()
    }
  },

  // One debounced runner per terminal, so a keystroke does not trigger a
  // buffer read + layout + re-render for every character.
  _debouncedOpenSuggestions () {
    if (!this._openSuggestionsDebounced) {
      this._openSuggestionsDebounced = debounce(() => {
        if (!this.canShowSuggestions()) return
        const data = this.getCurrentInput()
        if (!data) {
          this.closeSuggestions()
          return
        }
        const cursorPos = this.getCursorPosition()
        this.openSuggestions(cursorPos, data)
      }, 80)
    }
    this._openSuggestionsDebounced()
  },

  onPasswordPromptDetected () {
    window.store.notifyTabPasswordPrompt(this.props.tab.id)
    this.showPendingPasswordSuggestions()
  },

  showPendingPasswordSuggestions () {
    if (
      !this.attachAddon?._passwordPromptDetected ||
      !this.canShowSuggestions() ||
      this.state.sessionStopped ||
      !this.isElementVisible()
    ) {
      return
    }
    const cursorPos = this.getCursorPosition()
    if (cursorPos) {
      refsStatic
        .get('terminal-suggestions')
        ?.openPasswordSuggestions(cursorPos)
    }
  },

  onPasswordPromptCancelled () {
    window.store.clearTabPasswordPrompt(this.props.tab.id)
    const suggestions = refsStatic.get('terminal-suggestions')
    if (suggestions?.state?.passwordMode) {
      this.closeSuggestions()
    }
  },

  getCmd () {
    return this.cmdAddon?.getCurrentCommand() ?? ''
  },

  getCwd () {
    // Use shell integration CWD if available
    if (this.cmdAddon && this.cmdAddon.hasShellIntegration()) {
      const cwd = this.cmdAddon.getCwd()
      if (cwd) {
        this.setCwd(cwd)
        return cwd
      }
    }
    // Fallback: no longer needed with shell integration
    return ''
  },

  setCwd (cwd: string) {
    this.props.setCwd(cwd)
  },

  /**
   * Where the shell was started. Shell integration reports the live cwd, but
   * only some shells can (PowerShell, bash/zsh/fish - not cmd), and it arrives
   * one prompt late; a relative path the user ctrl+clicks still has to resolve
   * before that, so this is the base until a live cwd exists.
   */
  setInitialCwd (cwd: string) {
    this.initialCwd = cwd || ''
  },

  /**
   * Base directory for resolving a local path from terminal output: the live
   * shell cwd when shell integration gives us one, else the start directory.
   */
  getLinkCwd () {
    const live = this.cmdAddon?.getCwd()
    if (live) {
      return live
    }
    return this.initialCwd || ''
  },

  shouldUseManualHistory () {
    return !this.cmdAddon || !this.cmdAddon.hasShellIntegration()
  },

  parse (rawText: string) {
    let result = ''
    const len = rawText.length
    for (let i = 0; i < len; i++) {
      if (rawText[i] === '\b') {
        result = result.slice(0, -1)
      } else {
        result += rawText[i]
      }
    }
    return result
  }
} satisfies ThisType<TerminalHost>
