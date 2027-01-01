import ListItemActions from '../common/list-item-actions'
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import type { HistoryEntry } from '../../store/init-state'
import classnames from 'classnames'
import createTitle, { createTitleTag } from '../../common/create-title'
import { DeleteOutlined, BookFilled } from '@ant-design/icons'
import { refsStatic } from '../common/ref'

interface Props {
  item: HistoryEntry
  openOnDoubleClick?: boolean
  onClose?: () => void
}

export default function HistoryItem (props: Props) {
  const { store } = window
  const {
    item,
    openOnDoubleClick
  } = props
  const [active, setActive] = useState(false)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // used by the system menu submenu, which has to dismiss its popover
  const closeMenu = props.onClose

  const handleClick = useCallback(() => {
    // with doubleClickToOpenBookmark on, a click only marks the row — the
    // session opens on the double click below
    if (openOnDoubleClick) {
      setActive(true)
      return
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
    }
    timeoutRef.current = setTimeout(() => {
      if (item.tab) store.onSelectHistory(item.tab)
    }, 10)
    if (closeMenu) {
      closeMenu()
    }
  }, [item.tab, openOnDoubleClick, closeMenu])

  const handleDoubleClick = useCallback(() => {
    if (openOnDoubleClick && item.tab) {
      store.onSelectHistory(item.tab)
      if (closeMenu) {
        closeMenu()
      }
    }
  }, [item.tab, openOnDoubleClick, closeMenu])

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
      }
    }
  }, [])

  function handleDelete (e: MouseEvent) {
    e.stopPropagation()
    const { id } = item
    const i = store.history.findIndex((i) => i.id === id)
    if (i !== -1) {
      store.history.splice(i, 1)
    }
  }

  function handleBookmark (e: MouseEvent) {
    e.stopPropagation()
    if (item.tab) refsStatic.get('bookmark-from-history-modal')?.show(item.tab)
  }
  if (!item.tab) {
    return null
  }
  const title = createTitle(item.tab)
  const { color, icon } = item.tab
  const tag = color || icon
    ? createTitleTag({
      color: typeof color === 'string' ? color : undefined,
      icon: typeof icon === 'string' ? icon : undefined
    })
    : null
  return (
    <div
      className={classnames('item-list-unit', { active })}
      title={title}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      <div className='pd1y pd2x list-item-title history-item-title'>
        {tag}
        <span className='elli'>{title}</span>
      </div>
      <ListItemActions>
        <BookFilled
          className='list-item-bookmark'
          title={window.translate('bookmark')}
          onClick={handleBookmark}
        />
        <DeleteOutlined
          className='list-item-edit'
          onClick={handleDelete}
        />
      </ListItemActions>
    </div>
  )
}
