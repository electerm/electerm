import PasswordOption from '../common/password-option'
import React from 'react'
import { CloseCircleOutlined } from '@ant-design/icons'

const SuggestionItem = ({ item, onSelect, onDelete }) => {
  const handleClick = () => {
    onSelect(item)
  }

  const handleDelete = (e) => {
    e.stopPropagation()
    onDelete(item)
  }

  if (item.type === 'PW') {
    return (
      <button type='button' className='suggestion-item' disabled={item.disabled} onClick={handleClick}>
        <PasswordOption item={item} />
      </button>
    )
  }

  return (
    <div className='suggestion-item' onClick={handleClick}>
      <span className='suggestion-command'>
        {item.command}
      </span>
      {item.hint && (
        <span className='suggestion-hint'>
          {item.hint}
        </span>
      )}
      <span className='suggestion-type'>
        {item.type}
      </span>
      {item.type === 'H' && (
        <CloseCircleOutlined
          className='suggestion-delete'
          onClick={handleDelete}
        />
      )}
    </div>
  )
}

export default SuggestionItem
