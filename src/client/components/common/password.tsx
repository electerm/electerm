import { useState, useCallback, type ComponentProps, type FocusEvent, type KeyboardEvent } from 'react'
import {
  Input,
  Tag
} from 'antd'

type Props = ComponentProps<typeof Input.Password>
type KeyEvent = KeyboardEvent<globalThis.HTMLInputElement>
type InputFocusEvent = FocusEvent<globalThis.HTMLInputElement>

export default function Password ({ ref, onKeyDown, onKeyUp, onFocus, onBlur, prefix, ...props }: Props) {
  const [isCapsLockOn, setIsCapsLockOn] = useState(false)

  const checkCapsLock = useCallback((event: KeyEvent | InputFocusEvent) => {
    if ('getModifierState' in event && typeof event.getModifierState === 'function') {
      const capsLockState = event.getModifierState('CapsLock')
      setIsCapsLockOn(capsLockState)
    }
  }, [])

  const handleKeyEvent = useCallback((event: KeyEvent) => {
    checkCapsLock(event)
    if (onKeyDown && event.type === 'keydown') {
      onKeyDown(event)
    }
    if (onKeyUp && event.type === 'keyup') {
      onKeyUp(event)
    }
  }, [onKeyDown, onKeyUp, checkCapsLock])

  const handleFocus = useCallback((event: InputFocusEvent) => {
    checkCapsLock(event)
    if (onFocus) {
      onFocus(event)
    }
  }, [onFocus, checkCapsLock])

  const handleBlur = useCallback((event: InputFocusEvent) => {
    setIsCapsLockOn(false)
    if (onBlur) {
      onBlur(event)
    }
  }, [onBlur])

  let capsPrefix = null
  if (isCapsLockOn) {
    capsPrefix = (
      <Tag color='orange' className='mg1r' variant='solid'>CAPS</Tag>
    )
  }

  let mergedPrefix = capsPrefix
  if (prefix) {
    mergedPrefix = (
      <>
        {capsPrefix}
        {prefix}
      </>
    )
  }

  return (
    <Input.Password
      {...props}
      ref={ref}
      prefix={mergedPrefix}
      onKeyDown={handleKeyEvent}
      onKeyUp={handleKeyEvent}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  )
}
