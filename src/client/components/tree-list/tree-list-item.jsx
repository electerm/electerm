/**
 * tree list for bookmarks
 */

import { memo } from 'react'
import { FolderOutlined, CodeOutlined, ArrowRightOutlined, EditOutlined } from '@ant-design/icons'
import { createTitleTag } from '../../common/create-title'
import classnames from 'classnames'
import highlight from '../common/highlight'
import ItemIcon from '../common/item-icon'
import uid from '../../common/uid'
import { parseSearchKeywords } from '../../common/search-keywords.js'

function areEqual (prevProps, nextProps) {
  const prevSelected = prevProps.selectedItemId === prevProps.item.id
  const nextSelected = nextProps.selectedItemId === nextProps.item.id
  const prevRowSelected = Boolean(prevProps.rowSelected)
  const nextRowSelected = Boolean(nextProps.rowSelected)

  return prevProps.isGroup === nextProps.isGroup &&
    prevProps.ownerId === nextProps.ownerId &&
    prevProps.parentId === nextProps.parentId &&
    prevProps.staticList === nextProps.staticList &&
    prevProps.keyword === nextProps.keyword &&
    prevProps.indentCapped === nextProps.indentCapped &&
    prevSelected === nextSelected &&
    prevRowSelected === nextRowSelected &&
    prevProps.item.id === nextProps.item.id &&
    prevProps.itemLevel === nextProps.itemLevel &&
    prevProps.itemColor === nextProps.itemColor &&
    prevProps.itemIcon === nextProps.itemIcon &&
    prevProps.itemDescription === nextProps.itemDescription &&
    prevProps.itemLabel === nextProps.itemLabel &&
    prevProps.itemPath === nextProps.itemPath
}

function TreeListItem (props) {
  const onSelect = (e) => {
    props.onSelect(e)
  }

  // Keep imported IDs typed and intact. The DOM path is only a display
  // attribute and can contain '#' within an ID.
  const dragItem = { id: props.item.id, ownerId: props.ownerId, isGroup: props.isGroup }

  const onDragOver = e => {
    props.onDragOver(e, dragItem)
  }

  const onDragStart = e => {
    props.onDragStart(e, dragItem)
  }

  const onDragEnter = e => {
    props.onDragEnter(e, dragItem)
  }

  const onDragLeave = e => {
    props.onDragLeave(e)
  }

  const onDrop = e => {
    props.onDrop(e, dragItem)
  }

  const {
    item,
    isGroup,
    selectedItemId
  } = props
  const cls = classnames(
    {
      selected: selectedItemId === item.id,
      // the keyboard cursor: the row the arrow keys are on, enter acts on it
      'kb-selected': props.rowSelected
    },
    'tree-item',
    {
      'is-category': isGroup,
      level2: item.level === 2
    }
  )
  const tag = isGroup ? '' : createTitleTag(item) || (props.workspace && <CodeOutlined className='bm-default' />)
  const folder = props.workspace
    ? <FolderOutlined className='bm-folder' style={{ color: item.color }} />
    : item.color && <span className='category-color-tag' style={{ backgroundColor: item.color }} />
  const groupTag = item.icon
    ? (
      <span className='bm-group-symbol'>
        <ItemIcon icon={item.icon} color={item.color} size={16} fallback={folder} />
        {props.workspace && item.color && <i style={{ backgroundColor: item.color }} />}
      </span>
      )
    : folder
  const title = isGroup
    ? item.title
    : props.itemLabel
  // the ancestor path first: with the indent capped, the row's own position in
  // the tree is no longer readable from the left edge alone
  const pathPrefix = props.itemPath ? props.itemPath + ' / ' : ''
  const titleAll = pathPrefix + title + (item.description ? ' - ' + item.description : '')
  // depth marker for rows the indent cap has stopped moving right, otherwise a
  // depth-6 row and a depth-9 row look like siblings. A single narrow glyph: it
  // sits in the text line of a panel that is already short of width.
  const depthMark = props.indentCapped
    ? <span className='tree-item-depth-mark'>›</span>
    : null
  const splitAt = props.workspace && !isGroup && item.title && item.host
    ? title.indexOf(item.title + ' - ')
    : -1
  const end = splitAt < 0 ? title.length : splitAt + item.title.length
  const detail = title.slice(end + 3)
  const titleHighlight = isGroup
    ? item.title || 'no title'
    : highlight(
      title.slice(0, end),
      parseSearchKeywords(props.keyword).include
    )
  const propsAll = {
    className: cls,
    title: titleAll,
    draggable: true,
    'data-touch-drag': 'bookmark',
    'data-item-id': item.id,
    'data-parent-id': props.parentId,
    'data-is-group': isGroup ? 'true' : 'false',
    onDragOver,
    onDragStart,
    onDragEnter,
    onDragLeave,
    onDrop
  }
  const titleProps = {
    className: 'tree-item-title',
    onClick: onSelect,
    'data-item-id': item.id,
    'data-is-group': isGroup ? 'true' : 'false',
    'data-parent-id': props.parentId
  }
  const key = item.id || uid()
  return (
    <div
      {...propsAll}
      key={key}
    >
      <div
        {...titleProps}
      >
        {depthMark}{isGroup ? groupTag : tag}
        <span className='elli bm-label'>
          {titleHighlight}
          {detail && <small>{highlight(detail, parseSearchKeywords(props.keyword).include)}</small>}
        </span>
        {props.workspace && !isGroup && (
          <span className='bm-action'>
            {props.staticList ? <ArrowRightOutlined /> : <EditOutlined />}
            <span>{window.translate(props.staticList ? 'connect' : 'edit')}</span>
          </span>
        )}
      </div>
    </div>
  )
}

export default memo(TreeListItem, areEqual)
