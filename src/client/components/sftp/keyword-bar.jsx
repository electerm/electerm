import { useState } from 'react'
import { CloseOutlined, FilterOutlined } from '@ant-design/icons'

export default function KeywordBar ({ inputRef, keyword, onFocus, onChange, onClose }) {
  // Keep IME candidates in the input without starting a remote directory
  // scan for each intermediate spelling.
  const [draft, setDraft] = useState(null)
  const label = window.translate('search')
  return (
    <div className='sftp-keyword-bar pd1x'>
      <FilterOutlined className='sftp-keyword-bar-icon mg1r' />
      <input
        ref={inputRef}
        className='sftp-keyword-bar-text'
        aria-label={label}
        placeholder={label}
        spellCheck={false}
        value={draft ?? keyword}
        onFocus={onFocus}
        onCompositionEnd={event => {
          setDraft(null)
          onChange(event.target.value)
        }}
        onChange={event => {
          if (event.nativeEvent.isComposing) setDraft(event.target.value)
          else onChange(event.target.value)
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
      />
      <CloseOutlined
        className='sftp-keyword-bar-close pointer'
        onClick={onClose}
      />
    </div>
  )
}
