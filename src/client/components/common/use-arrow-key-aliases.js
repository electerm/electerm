import { useEffect } from 'react'
import { isMacJs } from '../../common/constants'
import { getArrowAlias } from '../shortcuts/arrow-key-alias.js'

/**
 * Send a real arrow key through the main process so the focused control
 * behaves exactly as if the arrow key was pressed: native inputs move their
 * caret, the bookmark list moves its cursor, and xterm encodes the arrow for
 * the running application.
 */
function sendArrowKey (direction) {
  const pre = window.pre
  if (
    pre &&
    typeof pre.runGlobalAsync === 'function' &&
    !(window.et && window.et.isWebApp)
  ) {
    const request = pre.runGlobalAsync('sendArrowKey', direction)
    if (request && typeof request.catch === 'function') {
      request.catch(() => {})
    }
    return
  }
  // web app fallback: a synthetic event is enough for the React lists, and
  // caret movement is handled here because synthetic events do not perform
  // the browser's default action
  const key = 'Arrow' + direction
  const target = document.activeElement || document.body
  if (!target) {
    return
  }
  const isTextInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
  if (
    isTextInput &&
    (direction === 'Left' || direction === 'Right') &&
    typeof target.setSelectionRange === 'function' &&
    typeof target.selectionStart === 'number'
  ) {
    const start = target.selectionStart
    const end = target.selectionEnd
    const pos = direction === 'Left'
      ? Math.max(0, start - 1)
      : Math.min(target.value.length, end + 1)
    target.setSelectionRange(pos, pos)
    return
  }
  if (typeof target.dispatchEvent === 'function') {
    target.dispatchEvent(new window.KeyboardEvent('keydown', {
      key,
      code: key,
      bubbles: true,
      cancelable: true
    }))
  }
}

export default function useArrowKeyAliases () {
  useEffect(() => {
    const onKeyDown = event => {
      if (event.defaultPrevented || event.isComposing) {
        return
      }
      // the shortcut editor captures the next combo itself; never turn
      // alt+i into an arrow while the user is recording a shortcut
      if (document.querySelector('.shortcut-input')) {
        return
      }
      const store = window.store
      const direction = getArrowAlias(
        event,
        store && store.config,
        isMacJs
      )
      if (!direction) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      sendArrowKey(direction)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])
}
