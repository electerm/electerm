/**
 * Generic AI history component
 */
import { useState, useEffect, type MouseEvent } from 'react'
import { Space } from 'antd'
import { safeGetItemJSON, safeSetItemJSON } from '../../common/safe-local-storage'
import AiHistoryItem, { type HistoryActions, type HistoryEntry } from './ai-history-item'
import './ai-history.styl'

const MAX_HISTORY = 20

type HistoryProps = HistoryActions & {
  storageKey: string
  eventName?: string
}

function isHistoryEntry (item: unknown): item is HistoryEntry {
  return typeof item === 'string' || (!!item && typeof item === 'object' && !Array.isArray(item))
}

export function getHistory (storageKey: string): HistoryEntry[] {
  const history = safeGetItemJSON(storageKey, [])
  return Array.isArray(history) ? history.filter(isHistoryEntry) : []
}

export function addHistoryItem (storageKey: string, itemData: HistoryEntry, eventName?: string) {
  if (!itemData) return

  // Compare trimmed prompts or the serialized data for structured entries.
  let history = getHistory(storageKey)
  const itemStr = typeof itemData === 'string' ? itemData.trim() : JSON.stringify(itemData)

  if (!itemStr) return

  history = history.filter(h => {
    const hStr = typeof h === 'string' ? h.trim() : JSON.stringify(h)
    return hStr !== itemStr
  })

  // use original data structure to save
  const dataToSave = typeof itemData === 'string' ? itemData.trim() : itemData

  history.unshift(dataToSave)
  if (history.length > MAX_HISTORY) {
    history = history.slice(0, MAX_HISTORY)
  }
  safeSetItemJSON(storageKey, history)

  // Custom event to trigger update
  if (eventName) {
    window.dispatchEvent(new Event(eventName))
  }
}

export default function AiHistory (props: HistoryProps) {
  const { storageKey, eventName, ...actions } = props
  const [history, setHistory] = useState<HistoryEntry[]>([])

  const loadHistory = () => {
    setHistory(getHistory(storageKey))
  }

  useEffect(() => {
    loadHistory()
    if (eventName) {
      window.addEventListener(eventName, loadHistory)
      return () => {
        window.removeEventListener(eventName, loadHistory)
      }
    }
  }, [storageKey, eventName])

  const handleDelete = (item: HistoryEntry, event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const itemStr = typeof item === 'string' ? item : JSON.stringify(item)
    const newHistory = history.filter(h => {
      const hStr = typeof h === 'string' ? h : JSON.stringify(h)
      return hStr !== itemStr
    })
    setHistory(newHistory)
    safeSetItemJSON(storageKey, newHistory)
  }

  if (!history.length) {
    return null
  }

  return (
    <div className='ai-bookmark-history pd1b'>
      <Space size={[8, 8]} wrap>
        {history.map((item, index) => {
          const keyStr = typeof item === 'string' ? item : JSON.stringify(item)
          return (
            <AiHistoryItem
              key={keyStr + index}
              item={item}
              {...actions}
              onDelete={handleDelete}
            />
          )
        })}
      </Space>
    </div>
  )
}
