import { debounce } from 'lodash-es'
import { shouldMarkUnseenOutput } from '../../../common/tab-attention.js'
import message from '../../common/message'
import { notification } from '../../common/notification'
import AttachAddon from '../attach-addon-custom.js'
import { createTriggerManager } from '../automation/index.js'
import { isWin } from '../../../common/constants.js'
import { isUnsafeFilename } from '../../../common/file-drop-utils.js'
import { createCdCommand } from '../ssh-reload-state.js'
import { serialEncodes, serialEncoding } from '../../bookmark-form/common/encodes.js'

const feedDelay = 1000

/**
 * Everything that writes to the session: the socket attach addon, encoding,
 * quick commands / batch input, and the automation trigger manager that runs
 * on incoming data.
 */
export const attachMixin = {
  async initAttachAddon () {
    this.attachAddon = new AttachAddon(
      this.term,
      this.socket,
      isWin && !this.isRemote()
    )
    const { encode } = this.props.tab
    this.attachAddon.decoder = new TextDecoder(
      this.isSerial() ? serialEncoding(encode) : this.encode || encode || 'utf-8'
    )
    await this.attachAddon.activate(this.term)
    this.initTriggerManager()
  },

  switchEncoding (encode) {
    if (this.isSerial()) {
      // Reselecting the current label must preserve a partially received character.
      if (!serialEncodes.includes(encode) || encode === serialEncoding(this.props.tab.encode)) return
      // Keep the control frame ahead of the next keystroke and off broadcast.
      if (!this.attachAddon?._sendData || this.socket?.readyState !== 1) return
      const sent = this.sendControl(JSON.stringify({ action: 'serial-event', cmd: 'encoding', encode }))
      if (sent === false) return
      this.props.editTab(this.props.tab.id, { encode })
      // The attach addon switches decoders when the serial-encoding reply
      // arrives, after any data already in flight from the device.
      return
    }
    // The footer is available while the terminal is still connecting.
    const decoder = new TextDecoder(encode)
    this.encode = encode
    if (this.attachAddon) this.attachAddon.decoder = decoder
  },

  toggleKeepalive () {
    return this.setKeepalive(!this._keepaliveEnabled)
  },

  // Idempotent setter shared by the toolbar heartbeat icon and the MCP
  // `set_electerm_terminal_keepalive` tool, so both paths agree on one
  // state instead of each owning their own copy.
  // Returns the resulting flag; before the attach addon exists (terminal
  // not connected yet) the request is refused and false is returned.
  setKeepalive (enabled) {
    if (!this.attachAddon) {
      return false
    }
    this._keepaliveEnabled = !!enabled
    this.attachAddon.setKeepalive(this._keepaliveEnabled)
    return this._keepaliveEnabled
  },

  getKeepalive () {
    return !!this._keepaliveEnabled
  },

  batchInput (cmd) {
    // xterm fires onData synchronously. The caller already selected the
    // destinations, and this input isn't a keystroke to record or broadcast.
    this.sendingBatchInput = true
    try {
      if (!/[\r\n]/.test(cmd)) {
        this.attachAddon._sendData(cmd + '\r')
        return
      }
      // Let each terminal normalize line endings and bracket the paste if
      // its shell requested it. Enter must be outside the pasted block.
      const { term } = this
      const bracketed = term.modes.bracketedPasteMode && !term.options.ignoreBracketedPasteMode
      term.paste(cmd)
      // Without brackets a trailing newline already submits the last line.
      if (bracketed || !/[\r\n]$/.test(cmd)) {
        term.input('\r')
      }
    } finally {
      this.sendingBatchInput = false
      this.resetTypedLine()
      this.clearUserTypeExit()
    }
  },

  runQuickCommand (cmd, inputOnly = false) {
    if (this.term && this.attachAddon) {
      this.attachAddon._sendData(cmd + (inputOnly ? '' : '\r'))
      this.term.focus()
    }
  },

  cd (p) {
    if (isUnsafeFilename(p)) {
      return message.error('File name contains unsafe characters')
    }
    // Same shell resolution the session used: the bookmark/profile override
    // first, then the global setting. `localShell` is what actually spawned.
    const cmd = createCdCommand(p, {
      remote: !!this.isRemote(),
      // In electerm-web this is the client platform, which can differ from the server.
      windows: isWin,
      shell: this.localShell || (isWin ? this.props.tab.execWindows || this.props.config.execWindows : '')
    })
    if (cmd) {
      this.runQuickCommand(cmd)
    } else {
      message.warning('This shell does not support directory navigation from the file panel for this path')
    }
  },

  initTriggerManager () {
    this.disposeTriggerManager()
    if (!this.attachAddon) {
      return
    }
    const attachAddon = this.attachAddon
    this.triggerManager = createTriggerManager({
      attachAddon,
      send: (payload) => {
        if (payload) {
          attachAddon._sendData(payload)
        }
      },
      getTriggers: () => {
        try {
          return window.store.getEffectiveTriggers(this.props.tab)
        } catch (e) {
          return []
        }
      },
      onFire: ({ rule, matched, kind }) => {
        if (kind === 'notify' && rule) {
          notification.warning({
            message: window.translate('triggers') + ': ' + (rule.name || rule.match?.value || ''),
            description: String(matched || '').slice(-240),
            duration: 6
          })
        }
      }
    })
  },

  refreshTriggers () {
    try {
      this.triggerManager?.refresh()
    } catch (e) {
      console.debug(e)
    }
  },

  disposeTriggerManager () {
    try {
      this.triggerManager?.dispose()
    } catch (e) {
      console.debug(e)
    }
    this.triggerManager = null
  },

  // Called by attach-addon-custom once per flushed write, so the tab badge
  // updates without one notification per network chunk.
  notifyOnData () {
    // Check the pane at write time. A trailing debounce can fire after a
    // switch, or never fire at all while the terminal is streaming.
    const { store } = window
    const { id, batch } = this.props.tab
    if (!store.unseenTabIds.has(id) && shouldMarkUnseenOutput({
      mode: store._config.unseenTabOutput,
      visible: store[`activeTabId${batch}`] === id
    }) && store.tabs.some(t => t.id === id)) {
      store.unseenTabIds.add(id)
    }
    // Preserve the existing temporary icon and MCP activity signal.
    if (this.timers.movedFeed) {
      clearTimeout(this.timers.movedFeed)
      this.timers.movedFeed = null
    }
    this.nextFeedAt = Date.now() + feedDelay
    if (!this._notifyOnDataDebounced) {
      this._notifyOnDataDebounced = debounce(() => {
        this.nextFeedAt = 0
        window.store.notifyTabOnData(this.props.tab.id)
      }, feedDelay)
    }
    this._notifyOnDataDebounced()
  },

  // The previous feed can still be visible while a newer write awaits
  // its trailing notification. Preserve both deadlines through the move.
  restoreOutputActivity ({ feedAt, nextFeedAt, password }) {
    if (password) return
    const { id } = this.props.tab
    if (feedAt) window.store.notifyTabOnData(id, feedAt)
    if (!nextFeedAt) return
    this.nextFeedAt = nextFeedAt
    const notify = () => {
      this.nextFeedAt = 0
      this.timers.movedFeed = null
      window.store.notifyTabOnData(id, nextFeedAt)
    }
    const remaining = nextFeedAt - Date.now()
    if (remaining > 0) this.timers.movedFeed = setTimeout(notify, remaining)
    else notify()
  }
}
