import { Tag, Tooltip } from 'antd'
import type { MouseEvent } from 'react'

export type HistoryEntry = string | Record<string, unknown>

export type HistoryActions =
  | { renderItem?: undefined, onSelect: (item: string) => void }
  | {
    renderItem: (item: HistoryEntry) => { label: string, title?: string }
    onSelect: (item: HistoryEntry) => void
  }

type HistoryItemProps = HistoryActions & {
  item: HistoryEntry
  onDelete: (item: HistoryEntry, event: MouseEvent) => void
}

export default function AiHistoryItem (props: HistoryItemProps) {
  const {
    item,
    onSelect,
    onDelete,
    renderItem
  } = props

  // If a custom render function is provided, use it to get the display string and title
  // otherwise assume it's a string
  let displayItem = ''
  let fullItem = ''
  let handleSelect: () => void

  if (renderItem) {
    const renderedInfo = renderItem(item)
    displayItem = renderedInfo.label
    fullItem = renderedInfo.title || renderedInfo.label
    handleSelect = () => onSelect(item)
  } else if (typeof item === 'string') {
    fullItem = item
    displayItem = item.length > 50 ? `${item.slice(0, 50)}...` : item
    handleSelect = () => onSelect(item)
  } else {
    return null
  }

  const isLong = fullItem.length > 50
  const tagElem = (
    <Tag
      closable
      onClose={(event) => onDelete(item, event)}
      onClick={handleSelect}
      className='pointer'
    >
      <span className='ai-history-label'>{displayItem}</span>
    </Tag>
  )

  return isLong
    ? (
      <Tooltip title={fullItem}>
        {tagElem}
      </Tooltip>
      )
    : (
        tagElem
      )
}
