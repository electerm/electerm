import { Component } from '@electerm/manate/react/class-components'
import type { CSSProperties, SyntheticEvent } from 'react'
import { refsStatic, getTerminalRef } from '../common/ref'
import SuggestionItem, { type Suggestion } from './cmd-item'
import { aiSuggestionsCache, type CommandSuggestion } from '../../common/cache'
import type { ClientStore } from '../../types/platform'
import { appendMandatoryGuardrails } from '../ai/ai-guardrails'
import { isAIDisabled } from '../../common/ai-feature'
import classnames from 'classnames'
import {
  LoadingOutlined
} from '@ant-design/icons'

type Props = Pick<ClientStore, 'activeTabId'>

interface CursorPosition {
  left: number
  top: number
  cellHeight: number
  cellWidth?: number
}

interface State {
  cursorPosition: CSSProperties
  showSuggestions: boolean
  loadingAiSuggestions: boolean
  aiSuggestions: CommandSuggestion[]
  cmdIsDescription: boolean
  reverse: boolean
  cmd: string
  passwordMode: boolean
}

function isAiSuggestion (item: unknown): item is CommandSuggestion {
  return typeof item === 'object' && item !== null &&
    'type' in item && item.type === 'AI' &&
    'command' in item && typeof item.command === 'string'
}

export default class TerminalCmdSuggestions extends Component<Props, State> {
  declare restorePickerFrame?: number

  state: State = {
    cursorPosition: {},
    showSuggestions: false,
    loadingAiSuggestions: false,
    aiSuggestions: [],
    cmdIsDescription: false,
    reverse: false,
    cmd: '',
    passwordMode: false
  }

  componentDidMount () {
    refsStatic.add('terminal-suggestions', this)
  }

  componentDidUpdate (prevProps: Props) {
    const { activeTabId } = this.props
    if (prevProps.activeTabId === activeTabId) return
    if (this.state.showSuggestions) this.closeSuggestions()

    // Wait for the destination pane to be visible and the activating click
    // to finish before positioning the picker and listening for outside clicks.
    if (this.restorePickerFrame !== undefined) window.cancelAnimationFrame(this.restorePickerFrame)
    this.restorePickerFrame = window.requestAnimationFrame(() => {
      getTerminalRef(activeTabId)?.showPendingPasswordSuggestions()
    })
  }

  componentWillUnmount () {
    if (this.restorePickerFrame !== undefined) window.cancelAnimationFrame(this.restorePickerFrame)
    refsStatic.remove('terminal-suggestions')
  }

  parseAiSuggestions = (aiResponse: { response?: unknown } | void): CommandSuggestion[] => {
    if (typeof aiResponse?.response !== 'string') return []
    try {
      const commands: unknown = JSON.parse(aiResponse.response)
      if (!Array.isArray(commands)) return []
      return commands
        .filter((command: unknown): command is string => typeof command === 'string')
        .map(command => ({ command, type: 'AI' }))
    } catch (e) {
      console.log('parseAiSuggestions error:', e)
      return []
    }
  }

  getAiSuggestions = async (event: Pick<SyntheticEvent, 'stopPropagation'>) => {
    event.stopPropagation()
    const { cmd } = this.state
    const config = window.store.activeAIConfig
    if (!config?.roleAI || window.store.aiConfigMissing()) {
      window.store.toggleAIConfig()
      return
    }
    this.setState({
      loadingAiSuggestions: true
    })
    const prompt = `give me max 5 command suggestions for user input: "${cmd}", return pure json format result only, no extra words, no markdown format, follow this format: ["command1","command2"...]`
    const cacheKey = JSON.stringify([config.id, config.modelAI, cmd])
    const cached = aiSuggestionsCache.get(cacheKey)
    if (cached) {
      this.setState({
        loadingAiSuggestions: false,
        aiSuggestions: cached.filter(isAiSuggestion)
      })
      return
    }

    const aiResponse = await window.pre.runGlobalAsync(
      'AIchat',
      prompt,
      config.modelAI,
      appendMandatoryGuardrails(config.roleAI),
      config.baseURLAI,
      config.apiPathAI,
      config.apiKeyAI,
      config.proxyAI,
      false,
      config.authHeaderNameAI
    ).catch(
      window.store.onError
    )
    if (cmd !== this.state.cmd) {
      this.setState({
        loadingAiSuggestions: false
      })
      return
    }
    if (aiResponse && aiResponse.error) {
      this.setState({
        loadingAiSuggestions: false
      })
      return window.store.onError(
        new Error(aiResponse.error)
      )
    }
    const aiSuggestions = this.parseAiSuggestions(aiResponse)
    if (aiSuggestions.length) {
      aiSuggestionsCache.set(cacheKey, aiSuggestions)
    }
    this.setState({
      loadingAiSuggestions: false,
      aiSuggestions
    })
  }

  openSuggestions = (cursorPosition: CursorPosition | null, cmd: string) => {
    if (!cursorPosition || this.state.passwordMode) {
      return
    }
    if (!this.state.showSuggestions) {
      document.addEventListener('click', this.handleClickOutside)
      document.addEventListener('keydown', this.handleKeyDown)
    }

    const {
      left,
      top,
      cellHeight
    } = cursorPosition
    const w = window.innerWidth
    const h = window.innerHeight

    const position: CSSProperties = {}
    const reverse = top > h / 2

    // Use right position if close to right edge
    if (left > w / 2) {
      position.right = w - left
    } else {
      position.left = left
    }

    // Use bottom position if close to bottom edge
    if (reverse) {
      position.bottom = h - top + cellHeight * 1.5
    } else {
      position.top = top + cellHeight
    }
    this._suggestionsCache = null
    this.setState({
      showSuggestions: true,
      cursorPosition: position,
      cmd,
      reverse,
      passwordMode: false
    })
  }

  openPasswordSuggestions = (cursorPosition: CursorPosition) => {
    if (!this.state.showSuggestions) {
      document.addEventListener('click', this.handleClickOutside)
      document.addEventListener('keydown', this.handleKeyDown)
    }

    const {
      left,
      top,
      cellHeight
    } = cursorPosition
    const w = window.innerWidth
    const h = window.innerHeight

    const position: CSSProperties = {}
    const reverse = top > h / 2

    if (left > w / 2) {
      position.right = w - left
    } else {
      position.left = left
    }

    if (reverse) {
      position.bottom = h - top + cellHeight * 1.5
    } else {
      position.top = top + cellHeight
    }
    this.setState({
      showSuggestions: true,
      cursorPosition: position,
      cmd: '',
      reverse,
      passwordMode: true
    })
  }

  closeSuggestions = () => {
    document.removeEventListener('click', this.handleClickOutside)
    document.removeEventListener('keydown', this.handleKeyDown)
    const {
      aiSuggestions
    } = this.state
    if (aiSuggestions.length) {
      aiSuggestions.forEach(item => {
        window.store.addCmdHistory(item.command, 'aiCmdHistory')
      })
    }
    this._suggestionsCache = null
    this.setState({
      showSuggestions: false,
      aiSuggestions: [],
      passwordMode: false
    })
  }

  handleClickOutside = (event: globalThis.MouseEvent) => {
    const suggestionElement = document.querySelector('.terminal-suggestions-wrap')
    if (suggestionElement && event.target instanceof globalThis.Node && !suggestionElement.contains(event.target)) {
      this.closeSuggestions()
    }
  }

  handleKeyDown = (event: globalThis.KeyboardEvent) => {
    if (event.key === 'Escape') {
      this.closeSuggestions()
    }
  }

  handleDelete = (item: Suggestion) => {
    window.store.deleteCmdHistory(item.command)
  }

  handleSelect = (item: Suggestion) => {
    const { activeTabId } = window.store
    const terminal = getTerminalRef(activeTabId)
    if (!terminal?.term || !terminal.attachAddon) {
      console.log('No active terminal found')
      this.closeSuggestions()
      return
    }

    if (item.type === 'PW') {
      try {
        // Send password + Enter directly, no backspace needed
        terminal.attachAddon._sendData(item.command + '\r')
      } catch (e) {
        console.error('Failed to send password:', e)
      }
      terminal.term.focus()
      this.closeSuggestions()
      return
    }

    const { command } = item
    // Read current input from buffer directly to avoid stale state
    // (onData fires before echo, so this.state.cmd may lag behind)
    const currentInput = terminal.getCurrentInput() || ''
    let txt = ''
    if (currentInput && command.startsWith(currentInput)) {
      txt = command.slice(currentInput.length)
    } else {
      const pre = '\b'.repeat(currentInput.length)
      txt = pre + command
    }
    terminal.attachAddon._sendData(txt)
    // Update the terminal's currentInput to reflect the full command
    terminal.setCurrentInput(command)
    terminal.term.focus()
    this.closeSuggestions()
  }

  processCommands = (
    commands: readonly (string | undefined)[] = [],
    type: 'H' | 'B' | 'Q',
    uniqueCommands: Set<string>,
    res: Suggestion[]
  ) => {
    const { cmd } = this.state
    commands
      .filter((command): command is string => !!command && command.startsWith(cmd))
      .forEach(command => {
        if (!uniqueCommands.has(command)) {
          uniqueCommands.add(command)
          res.push({
            // Use stable key to avoid React re-mounting items on every render
            id: type + ':' + command,
            command,
            type
          })
        }
      })
  }

  getPasswordSuggestions = () => {
    const bookmarks = window.store.bookmarks || []
    const seen = new Set<string>()
    const res: Suggestion[] = []
    for (const b of bookmarks) {
      if (b.password && !seen.has(b.password)) {
        seen.add(b.password)
        res.push({
          id: 'PW:' + b.password,
          command: b.password,
          type: 'PW',
          hint: [b.username, [b.host, b.port].filter(Boolean).join(':')].filter(Boolean).join('@')
        })
      }
    }
    return this.state.reverse ? res.reverse() : res
  }

  _suggestionsCache: Suggestion[] | null = null
  _suggestionsCacheKey = ''

  getSuggestions = () => {
    const { cmd, reverse, aiSuggestions } = this.state
    // Subscribe to the histories only while the list is visible.
    const suggestions = window.store.terminalCommandSuggestions
    const cacheKey = cmd + '|' + reverse + '|' + (aiSuggestions?.length || 0) + '|' + (suggestions?.history?.length || 0) + '|' + (suggestions?.batch?.length || 0) + '|' + (suggestions?.quick?.length || 0)
    if (this._suggestionsCache && this._suggestionsCacheKey === cacheKey) {
      return this._suggestionsCache
    }
    const uniqueCommands = new Set<string>()
    const {
      history = [],
      batch = [],
      quick = []
    } = suggestions || {}
    const res: Suggestion[] = []
    aiSuggestions
      .forEach(item => {
        if (!uniqueCommands.has(item.command)) {
          uniqueCommands.add(item.command)
        }
        res.push({
          id: 'AI:' + item.command,
          ...item
        })
      })
    this.processCommands(history, 'H', uniqueCommands, res)
    this.processCommands(batch, 'B', uniqueCommands, res)
    this.processCommands(quick, 'Q', uniqueCommands, res)
    const finalRes = reverse ? res.reverse() : res
    this._suggestionsCache = finalRes
    this._suggestionsCacheKey = cacheKey
    return finalRes
  }

  renderAIIcon () {
    const e = window.translate
    const {
      loadingAiSuggestions
    } = this.state
    if (loadingAiSuggestions) {
      return (
        <>
          <LoadingOutlined /> {e('getAiSuggestions')}
        </>
      )
    }
    const aiProps = {
      onClick: this.getAiSuggestions,
      className: 'pointer'
    }
    return (
      <div {...aiProps}>
        {e('getAiSuggestions')}
      </div>
    )
  }

  renderSticky (pos: 'top' | 'bottom') {
    const {
      reverse
    } = this.state
    if (isAIDisabled()) {
      return null
    }
    if (
      (pos === 'top' && !reverse) ||
      (pos === 'bottom' && reverse)
    ) {
      return null
    }
    return (
      <div className='terminal-suggestions-sticky'>
        {this.renderAIIcon()}
      </div>
    )
  }

  render () {
    const { showSuggestions, cursorPosition, reverse, passwordMode } = this.state
    if (!showSuggestions) {
      return null
    }
    const suggestions = passwordMode
      ? this.getPasswordSuggestions()
      : this.getSuggestions()
    const cls = classnames('terminal-suggestions-wrap', {
      reverse
    })
    return (
      <div className={cls} style={cursorPosition}>
        {!passwordMode && this.renderSticky('top')}
        <div className='terminal-suggestions-list'>
          {
            suggestions.map(item => {
              return (
                <SuggestionItem
                  key={item.id}
                  item={item}
                  onSelect={this.handleSelect}
                  onDelete={this.handleDelete}
                />
              )
            })
          }
        </div>
        {!passwordMode && this.renderSticky('bottom')}
      </div>
    )
  }
}
