import { useEffect, useRef } from 'react'
import {
  Input
} from 'antd'
import Password from './password'

export default function InputAutoFocus (props) {
  const { type, selectall = false, skipOnMobile = false, ref, ...rest } = props
  const inputRef = useRef(null)
  const isFirstRender = useRef(true)

  useEffect(() => {
    if (inputRef.current && !(skipOnMobile && window.store?.isMobile)) {
      // Widening Settings can mount the editor while a list search is
      // active. Keep further keystrokes in that search.
      const list = document.activeElement?.closest('.setting-row-left')
      const input = inputRef.current.input || inputRef.current
      if (list && document.activeElement.matches('input, textarea') &&
        input.closest?.('.setting-row-right')?.parentElement === list.parentElement) return
      const { value } = props
      if (value && selectall && isFirstRender.current) {
        inputRef.current.focus()
        if (inputRef.current.setSelectionRange) {
          inputRef.current.setSelectionRange(0, value.length)
        } else if (inputRef.current.select) {
          inputRef.current.select()
        }
        isFirstRender.current = false
      } else {
        inputRef.current.focus()
      }
    }
  }, [props.selectall, skipOnMobile])

  let InputComponent
  switch (type) {
    case 'password':
      InputComponent = Password
      break
    default:
      InputComponent = Input
  }

  const handleRef = (node) => {
    inputRef.current = node
    if (typeof ref === 'function') {
      ref(node)
    } else if (ref) {
      ref.current = node
    }
  }

  return (
    <InputComponent
      ref={handleRef}
      {...rest}
    />
  )
}
