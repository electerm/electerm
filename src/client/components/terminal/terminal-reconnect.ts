import { needsInteractiveInput } from './interactive-prompt-state.ts'

import type { StoreTab } from '../../store/init-state'

export interface ReconnectTimers {
  reconnectTimer?: ReturnType<typeof setTimeout> | null
  reconnectCountdown?: ReturnType<typeof setInterval> | null
}

interface ReconnectPane {
  props: {
    tab: StoreTab
    config: { autoReconnectTerminal?: boolean }
    reloadTab(tab: StoreTab): void
  }
  timers: ReconnectTimers
  onClose?: boolean
  setState(state: { reconnectCountdown: number | null }): void
}

// Timer handles stay on the pane so its ordinary unmount cleanup still
// cancels both the pending reconnect and its visible countdown.
function clearReconnectTimers (timers: ReconnectTimers) {
  clearTimeout(timers.reconnectTimer ?? undefined)
  clearInterval(timers.reconnectCountdown ?? undefined)
}

export function scheduleReconnect (pane: ReconnectPane, delay = 3000) {
  clearReconnectTimers(pane.timers)
  const seconds = Math.round(delay / 1000)
  pane.setState({ reconnectCountdown: seconds })
  let remaining = seconds
  pane.timers.reconnectCountdown = setInterval(() => {
    remaining -= 1
    if (remaining <= 0) {
      clearInterval(pane.timers.reconnectCountdown ?? undefined)
      pane.timers.reconnectCountdown = null
    }
    pane.setState({ reconnectCountdown: remaining <= 0 ? null : remaining })
  }, 1000)
  pane.timers.reconnectTimer = setTimeout(() => {
    clearInterval(pane.timers.reconnectCountdown ?? undefined)
    pane.timers.reconnectCountdown = null
    pane.setState({ reconnectCountdown: null })
    if (
      pane.onClose ||
      !pane.props.config.autoReconnectTerminal ||
      // re-checked here: the prompt may have been taken back while the
      // countdown was running, and its message races the socket close
      needsInteractiveInput(pane.props.tab.id)
    ) {
      return
    }
    const reconnectCount = (pane.props.tab.autoReConnect || 0) + 1
    pane.props.reloadTab({ ...pane.props.tab, autoReConnect: reconnectCount })
  }, delay)
}

export function cancelReconnect (pane: ReconnectPane) {
  clearReconnectTimers(pane.timers)
  pane.timers.reconnectTimer = null
  pane.timers.reconnectCountdown = null
  pane.setState({ reconnectCountdown: null })
}
