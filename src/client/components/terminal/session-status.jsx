import { memo, useEffect, useLayoutEffect, useRef } from 'react'

const e = window.translate

// Follow the last output row without writing UI text into the buffer that
// xterm searches, copies, saves to a log and replays after a reconnect.
function followOutput (term, notice) {
  const pane = notice.parentElement
  const root = term.element
  const screen = root.querySelector('.xterm-screen')
  const touchAction = root.style.touchAction
  // The dead session no longer accepts input. This changes only the cursor
  // mode, which is excluded when restoring a screen. Raw mode prints escapes.
  if (!term.displayRaw && term.modes.showCursor) term.write('\x1b[?25l')
  function position () {
    const buffer = term.buffer.active
    root.style.touchAction = buffer.baseY ? touchAction : 'pan-y'
    notice.hidden = buffer.viewportY !== buffer.baseY
    if (notice.hidden || !screen.clientHeight) return

    // A full-screen program owns the entire alternate grid. On the normal
    // screen, also check for lines painted below a repositioned cursor.
    let rows = term.rows
    if (buffer.type === 'normal') {
      const cursor = buffer.cursorY + Number(term.modes.showCursor)
      while (rows > cursor && !buffer.getLine(buffer.baseY + rows - 1)?.translateToString(true)) rows--
    }
    const cellHeight = screen.clientHeight / term.rows
    const origin = pane.getBoundingClientRect()
    const grid = screen.getBoundingClientRect()
    const top = grid.top - origin.top + pane.scrollTop
    notice.style.left = (grid.left - origin.left) + 'px'
    notice.style.top = Math.ceil(top + rows * cellHeight) + 'px'
    notice.style.fontFamily = term.options.fontFamily
    notice.style.fontSize = term.options.fontSize + 'px'
    notice.style.lineHeight = cellHeight + 'px'
    // Scroll by whole rows to reveal the notice without clipping the top
    // line. Its one-line bottom padding leaves room to round up.
    const overflow = notice.offsetTop + notice.offsetHeight - cellHeight - pane.clientHeight
    pane.scrollTop = overflow > 0 ? top + Math.ceil((overflow - top) / cellHeight) * cellHeight : 0
  }
  // With no history xterm can turn wheel events into arrow keys. Let the
  // browser scroll the extra rows instead, including in a full-screen app.
  function onWheel (event) {
    if (!term.buffer.active.baseY) event.stopPropagation()
  }
  pane.addEventListener('wheel', onWheel, true)
  const observer = new window.ResizeObserver(position)
  observer.observe(screen)
  observer.observe(notice)
  observer.observe(pane)
  const listeners = [term.onScroll(position), term.onWriteParsed(position), term.onResize(position)]
  position()
  return () => {
    root.style.touchAction = touchAction
    pane.removeEventListener('wheel', onWheel, true)
    observer.disconnect()
    listeners.forEach(listener => listener.dispose())
    pane.scrollTop = 0
  }
}

function Rule () {
  return <div className='session-rule' aria-hidden='true'>{'='.repeat(100)}</div>
}

export default memo(function SessionStatus ({
  term,
  active,
  theme,
  disconnected,
  countdown,
  reloadLabel,
  reloadShortcut,
  closeShortcut,
  onReload,
  onClose,
  onCancel,
  children
}) {
  const ref = useRef(null)
  useLayoutEffect(() => followOutput(term, ref.current), [term])
  useEffect(() => {
    if (!active) return

    // A failed start can leave focus on body. After a disconnect, it can
    // still be on this pane's xterm textarea, which handles keys at target.
    const onKeyDown = event => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          (event.target !== document.body && event.target !== term.textarea)) return
      const dialogs = document.querySelectorAll('.custom-modal-wrap, [aria-modal="true"]')
      if (Array.from(dialogs).some(dialog => dialog.getClientRects().length)) return

      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) onReload()
    }
    document.body.addEventListener('keydown', onKeyDown, true)
    return () => document.body.removeEventListener('keydown', onKeyDown, true)
  }, [active, term, onReload])

  const reloadKeys = [reloadShortcut, 'Enter'].filter(Boolean).join(' / ')
  const closeKeys = closeShortcut?.replace(/(^|\+)\w/g, key => key.toUpperCase())
  // A bubbling click would reactivate the just-replaced or removed tab.
  const stop = fn => event => {
    event.stopPropagation()
    fn()
  }
  return (
    <div
      ref={ref}
      className='terminal-session-stopped'
      style={{ color: theme.foreground }}
      onTouchStart={event => event.stopPropagation()}
    >
      <Rule />
      <div className='session-notice'>
        {children || (
          <span role='status'>
            {countdown != null
              ? `${e('autoReconnectTerminal')} ${countdown}s`
              : e(disconnected ? 'socketCloseTip' : 'stopped')}
          </span>
        )}
        {countdown != null && <button type='button' aria-label={e('cancel')} onClick={stop(onCancel)}>[{e('cancel')}]</button>}
        <div className='terminal-session-actions'>
          <button type='button' title={`${reloadLabel} (${reloadKeys})`} aria-label={reloadLabel} onClick={stop(onReload)}>
            [{reloadLabel}]<kbd> Enter</kbd>
          </button>
          <button type='button' title={closeKeys ? `${e('close')} (${closeKeys})` : e('close')} aria-label={e('close')} onClick={stop(onClose)}>
            [{e('close')}]{closeKeys && <kbd> {closeKeys}</kbd>}
          </button>
        </div>
      </div>
      <Rule />
    </div>
  )
})
