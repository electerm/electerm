import { memo, useEffect } from 'react'
import { Button } from 'antd'
import {
  ReloadOutlined,
  DisconnectOutlined,
  ClockCircleOutlined,
  CodeOutlined
} from '@ant-design/icons'
import TerminalErrorHandle from './terminal-error-handle.jsx'

const e = window.translate

/**
 * Shown over a dead terminal pane. Deliberately a DOM overlay and not
 * `term.write()`: anything written into the buffer is captured by
 * `socketMixin.getReloadState()` (serializeAddon + alternate-buffer snapshot)
 * and replayed into the *next* session after a restart, and it would also land
 * in the terminal log file and in copy selections.
 *
 * Keep the failure message and the actions together in small split panes.
 */
export default memo(function SessionStatusOverlay ({
  active,
  terminalInput,
  stopped,
  countdown,
  sessionName,
  local,
  error,
  onEditBookmark,
  reloadLabel,
  reloadShortcut,
  closeShortcut,
  onReload,
  onClose
}) {
  const reconnecting = countdown !== null && countdown !== undefined
  const visible = stopped || reconnecting
  useEffect(() => {
    if (!active || !visible) return

    // A failed start can leave focus on body. After a disconnect, it can
    // still be on this pane's xterm textarea, which handles keys at target.
    const onKeyDown = event => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          (event.target !== document.body && event.target !== terminalInput)) return
      const dialogs = document.querySelectorAll('.custom-modal-wrap, [aria-modal="true"]')
      if (Array.from(dialogs).some(dialog => dialog.getClientRects().length)) return

      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) onReload()
    }
    document.body.addEventListener('keydown', onKeyDown, true)
    return () => document.body.removeEventListener('keydown', onKeyDown, true)
  }, [active, visible, terminalInput, onReload])
  if (!visible && !error?.message) return null
  const failure = error?.message && (
    <TerminalErrorHandle
      errorMessage={error.message}
      showEditBookmarkButton={error.from === 'bookmarks' && !!error.srcId}
      onEditBookmark={onEditBookmark}
    />
  )
  // An initialization error can also occur before the session has stopped.
  if (!visible) return failure

  const language = window.store.config.language || window.initLanguage
  const zh = /^zh/i.test(language)
  const title = local
    ? (failure ? (zh ? '终端启动失败' : 'Terminal failed to start') : (zh ? '终端已退出' : 'Terminal exited'))
    : (failure ? (zh ? '连接失败' : 'Connection failed') : (zh ? '连接已断开' : 'Disconnected'))
  const reconnect = zh ? '重新连接' : /^en/i.test(language) ? 'Reconnect' : e('retry')
  const retry = reloadLabel || (local ? e('reload') : reconnect)
  const Icon = reconnecting ? ClockCircleOutlined : local ? CodeOutlined : DisconnectOutlined

  const reloadKeys = [reloadShortcut, 'Enter'].filter(Boolean).join(' / ')
  // The click must not reach `session.jsx`'s handleClick, which does
  // `store.activeTabId = this.props.tab.id`. It fires after this handler, so it
  // would point activeTabId back at the tab we are in the middle of replacing
  // (reload) or removing (close) - leaving it naming a tab that no longer
  // exists. The keyboard shortcuts never had this problem: no click, no bubble.
  const stop = fn => event => {
    event.stopPropagation()
    fn()
  }
  return (
    <div className='terminal-session-stopped session-recovery'>
      <div className='recovery-heading' role='status'>
        <span className='recovery-symbol' aria-hidden='true'><Icon /></span>
        <div className='recovery-identity'>
          <strong>{title}</strong>
          {sessionName && <div title={sessionName}>{sessionName}</div>}
        </div>
      </div>
      {failure}
      {reconnecting && (
        <div className='recovery-countdown' role='timer'>
          {zh ? `${countdown} 秒后自动重连` : `Reconnecting in ${countdown}s`}
        </div>
      )}
      <div className='terminal-session-actions'>
        <Button
          type='text'
          title={[e('close'), closeShortcut].filter(Boolean).join(' · ')}
          onClick={stop(onClose)}
        >
          {e('close')}
          {closeShortcut && <kbd>{closeShortcut.replace(/\b[a-z]/g, c => c.toUpperCase())}</kbd>}
        </Button>
        <Button
          type='primary'
          icon={<ReloadOutlined />}
          title={`${retry} · ${reloadKeys}`}
          aria-label={retry}
          onClick={stop(onReload)}
        >
          {retry}
          <kbd>Enter</kbd>
        </Button>
      </div>
    </div>
  )
})
