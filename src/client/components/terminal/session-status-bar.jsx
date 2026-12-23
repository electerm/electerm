import { memo, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Button } from 'antd'
import {
  DisconnectOutlined,
  StopOutlined,
  ReloadOutlined,
  CloseOutlined
} from '@ant-design/icons'

const e = window.translate

// Keep these actions outside xterm's buffer and its viewport. They must not
// obscure the last output or end up in copies, logs or a replayed screen.
export default memo(function SessionStatusBar ({
  host,
  active,
  terminalInput,
  disconnected,
  countdown,
  reloadLabel,
  reloadShortcut,
  closeShortcut,
  onReload,
  onClose,
  onCancel
}) {
  useEffect(() => {
    if (!active) return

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
  }, [active, terminalInput, onReload])
  if (!host) return null

  const reloadKeys = [reloadShortcut, 'Enter'].filter(Boolean).join(' / ')
  const reconnecting = countdown != null
  const message = reconnecting ? e('autoReconnectTerminal') : e(disconnected ? 'socketCloseTip' : 'stopped')
  // A bubbling click would reactivate the just-replaced or removed tab.
  const stop = fn => event => {
    event.stopPropagation()
    fn()
  }
  return createPortal(
    <div className='terminal-session-stopped'>
      <div className='session-status-message' role='status' title={message} aria-label={message}>
        <DisconnectOutlined />
        <span className='session-status-text'>{message}</span>
        {reconnecting && <span className='session-status-countdown'>{countdown}s</span>}
      </div>
      {reconnecting && (
        <Button
          type='text'
          size='small'
          icon={<StopOutlined />}
          aria-label={e('cancel')}
          title={e('cancel')}
          onClick={stop(onCancel)}
        >
          <span className='session-cancel-label'>{e('cancel')}</span>
        </Button>
      )}
      <kbd className='session-status-key'>Enter</kbd>
      <div className='terminal-session-actions'>
        <Button
          type='primary'
          size='small'
          icon={<ReloadOutlined />}
          title={`${reloadLabel} (${reloadKeys})`}
          aria-label={reloadLabel}
          onClick={stop(onReload)}
        >
          <span className='session-action-label'>{reloadLabel}</span>
        </Button>
        <Button
          size='small'
          icon={<CloseOutlined />}
          title={`${e('close')} (${closeShortcut})`}
          aria-label={e('close')}
          onClick={stop(onClose)}
        >
          <span className='session-action-label'>{e('close')}</span>
        </Button>
      </div>
    </div>,
    host
  )
})
