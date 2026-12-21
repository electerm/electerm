import { passwordSuggestions, selectedPassword } from '../../common/password-suggestions'
import { Component } from 'manate/react/class-components'
import { refsStatic, refs } from '../common/ref'
import SuggestionItem from './cmd-item'
import { aiSuggestionsCache } from '../../common/cache'
import { appendMandatoryGuardrails } from '../ai/ai-guardrails'
import { isAIDisabled } from '../../common/ai-feature'
import classnames from 'classnames'
import {
  KeyOutlined, LoadingOutlined
} from '@ant-design/icons'

export default class TerminalCmdSuggestions extends Component {
  state = {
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

  componentDidUpdate (prevProps) {
    const { activeTabId } = this.props
    if (prevProps.activeTabId === activeTabId) return
    if (this.state.showSuggestions) this.closeSuggestions()

    // Wait for the destination pane to be visible and the activating click
    // to finish before positioning the picker and listening for outside clicks.
    window.cancelAnimationFrame(this.restorePickerFrame)
    this.restorePickerFrame = window.requestAnimationFrame(() => {
      refs.get('term-' + activeTabId)?.showPendingPasswordSuggestions()
    })
  }

  componentWillUnmount () {
    window.cancelAnimationFrame(this.restorePickerFrame)
    document.removeEventListener('click', this.handleClickOutside)
    document.removeEventListener('keydown', this.handleKeyDown)
    window.removeEventListener('keydown', this.dismissPasswordPicker, true)
    refsStatic.remove('terminal-suggestions')
  }

  parseAiSuggestions = (aiResponse) => {
    try {
      return JSON.parse(aiResponse.response).map(d => {
        return {
          command: d,
          type: 'AI'
        }
      })
    } catch (e) {
      console.log('parseAiSuggestions error:', e)
      return []
    }
  }

  getAiSuggestions = async (event) => {
    event.stopPropagation()
    const { cmd } = this.state
    if (window.store.aiConfigMissing()) {
      window.store.toggleAIConfig()
      return
    }
    this.setState({
      loadingAiSuggestions: true
    })
    const config = window.store.activeAIConfig
    const prompt = `give me max 5 command suggestions for user input: "${cmd}", return pure json format result only, no extra words, no markdown format, follow this format: ["command1","command2"...]`
    const cacheKey = JSON.stringify([config.id, config.modelAI, cmd])
    const cached = aiSuggestionsCache.get(cacheKey)
    if (cached) {
      this.setState({
        loadingAiSuggestions: false,
        aiSuggestions: cached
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

  openSuggestions = (cursorPosition, cmd) => {
    if (this.state.passwordMode) {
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

    const position = {}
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

  dismissPasswordPicker = event => {
    if (event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    this.closeSuggestions()
  }

  openPasswordSuggestions = (cursorPosition) => {
    window.addEventListener('keydown', this.dismissPasswordPicker, true)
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

    const position = {}
    const reverse = top > h / 2

    if (left > w / 2) {
      position.right = Math.max(12, w - left)
    } else {
      position.left = Math.max(12, left)
    }
    position.maxWidth = Math.min(680, w - 24)
    position.maxHeight = Math.min(340, (reverse ? top - cellHeight * 1.5 : h - top - cellHeight) - 12)
    // Leave room for the connection stamp even near the middle of a narrow window.
    const offset = left > w / 2 ? 'right' : 'left'
    position[offset] = Math.max(12, Math.min(position[offset], w - 392))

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
    window.removeEventListener('keydown', this.dismissPasswordPicker, true)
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

  handleClickOutside = (event) => {
    const suggestionElement = document.querySelector('.terminal-suggestions-wrap')
    if (suggestionElement && !suggestionElement.contains(event.target)) {
      this.closeSuggestions()
    }
  }

  handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      this.closeSuggestions()
    }
  }

  handleDelete = (item) => {
    window.store.deleteCmdHistory(item.command)
  }

  handleSelect = (item) => {
    const { activeTabId } = window.store
    const terminal = refs.get('term-' + activeTabId)
    if (!terminal) {
      console.log('No active terminal found')
      this.closeSuggestions()
      return
    }

    if (item.type === 'PW') {
      try {
        const password = selectedPassword(window.store, item)
        if (password) {
          terminal.attachAddon._sendData(password + '\r')
        }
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

  processCommands = (commands = [], type, uniqueCommands, res) => {
    const { cmd } = this.state
    commands
      .filter(command => command && command.startsWith(cmd))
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
    const { activeTabId, bookmarks, tabs } = window.store
    const tab = tabs.find(item => item.id === activeTabId) || window.store.currentTab
    const resolve = item => window.store.applyProfile(item)
    return passwordSuggestions(bookmarks, tab ? resolve(tab) : {}, resolve)
  }

  _suggestionsCache = null
  _suggestionsCacheKey = ''

  getSuggestions = () => {
    // Memoize: only recompute when cmd, reverse, aiSuggestions, or props change
    const { cmd, reverse, aiSuggestions } = this.state
    const { suggestions } = this.props
    const cacheKey = cmd + '|' + reverse + '|' + (aiSuggestions?.length || 0) + '|' + (suggestions?.history?.length || 0) + '|' + (suggestions?.batch?.length || 0) + '|' + (suggestions?.quick?.length || 0)
    if (this._suggestionsCache && this._suggestionsCacheKey === cacheKey) {
      return this._suggestionsCache
    }
    const uniqueCommands = new Set()
    const {
      history = [],
      batch = [],
      quick = []
    } = suggestions || {}
    const res = []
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

  renderSticky (pos) {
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
      reverse: reverse && !passwordMode,
      'password-picker': passwordMode
    })
    return (
      <div className={cls} style={cursorPosition}>
        {passwordMode && (
          <div className='password-heading'>
            <KeyOutlined />
            {/^zh/i.test(window.store.config.language || window.initLanguage) ? '快捷填充密码' : 'Quick fill password'}
            <kbd>Esc</kbd>
          </div>
        )}
        {!passwordMode && this.renderSticky('top')}
        <div key={passwordMode ? 'passwords' : 'commands'} className='terminal-suggestions-list'>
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
