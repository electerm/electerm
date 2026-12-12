import ListItemActions from '../common/list-item-actions'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import classnames from 'classnames'
import createTitle, { createTitleTag } from '../../common/create-title'
import { DeleteOutlined, BookFilled } from '@ant-design/icons'
import { refsStatic } from '../common/ref'

export default function HistoryItem (props) {
  const { store } = window
  const {
    item,
    openOnDoubleClick
  } = props
  const [active, setActive] = useState(false)
  const timeoutRef = useRef(null)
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
      store.onSelectHistory(item.tab)
    }, 10)
    if (closeMenu) {
      closeMenu()
    }
  }, [item.tab, openOnDoubleClick, closeMenu])

  const handleDoubleClick = useCallback(() => {
    if (openOnDoubleClick) {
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

  function handleDelete (e) {
    e.stopPropagation()
    const { id } = item
    const i = store.history.findIndex((i) => i.id === id)
    if (i !== -1) {
      store.history.splice(i, 1)
    }
  }

  function handleBookmark (e) {
    e.stopPropagation()
    refsStatic.get('bookmark-from-history-modal')?.show(item.tab)
  }
  if (!item.tab) {
    return null
  }
  const title = createTitle(item.tab)
  return (
    <div
      className={classnames('item-list-unit', { active })}
      title={title}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      <div className='pd1y pd2x list-item-title history-item-title'>
        {createTitleTag(item.tab)}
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
