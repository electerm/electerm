import type { MouseEvent } from 'react'
import { CloseCircleOutlined } from '@ant-design/icons'

export interface Suggestion {
  id: string
  command: string
  type: 'AI' | 'H' | 'B' | 'Q' | 'PW'
  hint?: string
}

interface Props {
  item: Suggestion
  onSelect(item: Suggestion): void
  onDelete(item: Suggestion): void
}

const SuggestionItem = ({ item, onSelect, onDelete }: Props) => {
  const handleClick = () => {
    onSelect(item)
  }

  const handleDelete = (e: MouseEvent) => {
    e.stopPropagation()
    onDelete(item)
  }

  const isPassword = item.type === 'PW'
  const displayText = isPassword
    ? '••••••••'
    : item.command

  return (
    <div className='suggestion-item' onClick={handleClick}>
      <span className='suggestion-command'>
        {displayText}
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
