import type { TerminalHost } from './index'
import type { IBuffer, Terminal } from '@xterm/xterm'
import type { ISearchOptions, ISearchResultChangeEvent } from '@xterm/addon-search'

/**
 * Reading back what is on screen: search (xterm search addon + the result
 * bar), the normal-buffer overlay used when an app owns the alt buffer, and
 * plain text export of the current buffer.
 */
export const contentMixin = {
  getVisibleTerminal (): Terminal | null | undefined {
    return this.pausedTerm || this.term
  },

  toggleSearch () {
    window.store.toggleTerminalSearch()
  },

  onSearchResultsChange ({ resultIndex, resultCount }: ISearchResultChangeEvent) {
    if (!resultCount) this.releaseSearchViewport?.()
    window.store.storeAssign({
      termSearchMatchCount: resultCount,
      termSearchMatchIndex: resultIndex
    })

    this.updateSearchResults(resultIndex)
  },

  updateSearchResults (resultIndex: number) {
    if (!this.term || !this.searchAddon) return
    const matches = this.searchAddon._resultTracker.searchResults.map(result => result.row)

    this.setState({
      searchResults: matches,
      matchIndex: resultIndex,
      totalLines: this.term.buffer.active.length
    })
  },

  searchPrev (searchInput: string, options?: ISearchOptions) {
    if (this.searchAddon?.findPrevious(searchInput, options)) this.holdSearchViewport()
  },

  searchNext (searchInput: string, options?: ISearchOptions) {
    if (this.searchAddon?.findNext(searchInput, options)) this.holdSearchViewport()
  },

  holdSearchViewport () {
    const term = this.term
    if (!term) return
    const buffer = term.buffer.active
    const match = term.getSelectionPosition()
    if (!match || buffer.type !== 'normal' || buffer.viewportY !== buffer.baseY) return

    // A visible match leaves xterm following the live tail. Scroll back once
    // on the first write that moves it, then let xterm handle scrollback and
    // manual scrolling. The marker follows the line even in a full buffer.
    this.releaseSearchViewport?.(false)
    const row = match.start.y - buffer.viewportY
    const marker = term.registerMarker(row - buffer.cursorY)
    const viewportTop = () => Math.max(0, marker.line - row)
    const listener = term.onWriteParsed(() => {
      if (marker.isDisposed || term.buffer.active !== buffer || buffer.viewportY !== buffer.baseY) {
        this.releaseSearchViewport?.(false)
      } else if (viewportTop() < buffer.viewportY) {
        listener.dispose()
        term.scrollToLine(viewportTop())
      }
    })
    this.releaseSearchViewport = (resume = true) => {
      listener.dispose()
      // Resume following only if the user hasn't scrolled away.
      if (resume && term.buffer.active === buffer && buffer.viewportY === viewportTop()) {
        term.scrollToBottom()
      }
      marker.dispose()
      this.releaseSearchViewport = null
    }
  },

  openNormalBuffer () {
    const normal = this.term?.buffer.normal
    if (!normal) return
    const lines = Array.from({ length: normal.length }, (_, i) => {
      return normal.getLine(i)?.translateToString(false) ?? ''
    })
    this.setState({
      lines
    })
  },

  closeNormalBuffer () {
    this.setState({
      lines: []
    })
    this.term?.focus()
  },

  onBufferChange (buf: IBuffer) {
    this.bufferMode = buf.type
  },

  getTerminalBufferText () {
    const { addTimeStampToTermLog } = this.state
    const buffer = this.term?.buffer.active
    if (!buffer) return ''
    const len = buffer.length
    const rawLines = []
    for (let i = 0; i < len; i++) {
      const line = buffer.getLine(i)
      rawLines.push(line ? line.translateToString(false) : '')
    }
    // trim trailing blank lines before applying timestamps
    while (rawLines.length && !rawLines[rawLines.length - 1].trim()) {
      rawLines.pop()
    }
    if (!addTimeStampToTermLog) {
      return rawLines.join('\n')
    }
    return rawLines.map(text => {
      const now = new Date()
      const ts = `[${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(3, '0')}] `
      return ts + text
    }).join('\n')
  },

  /**
   * The whole buffer as clean plain text, for the touch select-text overlay.
   *
   * Differs from getTerminalBufferText() on purpose: that one is for log files
   * and keeps xterm's fixed-width padding (`translateToString(false)`), which
   * would trail a screen-full of spaces into a textarea and make every line
   * look wrapped. Here each row is right-trimmed, rows xterm reports as
   * `isWrapped` are glued back so a line the shell printed as one line is
   * copied as one line, and the blank rows scrollback starts out with are
   * dropped so the panel opens on real output.
   */
  getSelectableBufferText () {
    const buffer = this.getVisibleTerminal()?.buffer.active
    if (!buffer) return ''
    const len = buffer.length
    const lines = []
    for (let i = 0; i < len; i++) {
      const line = buffer.getLine(i)
      if (!line) {
        continue
      }
      const text = line.translateToString(true)
      if (line.isWrapped && lines.length) {
        lines[lines.length - 1] += text
      } else {
        lines.push(text)
      }
    }
    let start = 0
    let end = lines.length
    while (start < end && !lines[start].trim()) {
      start++
    }
    while (end > start && !lines[end - 1].trim()) {
      end--
    }
    return lines.slice(start, end).join('\n')
  }
} satisfies ThisType<TerminalHost>
