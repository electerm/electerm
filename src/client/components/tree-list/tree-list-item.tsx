/**
 * tree list for bookmarks
 */

import { memo, type DragEvent } from 'react'
import { createTitleTag } from '../../common/create-title'
import classnames from 'classnames'
import highlight from '../common/highlight'
import ItemIcon from '../common/item-icon'
import uid from '../../common/uid'
import { parseSearchKeywords } from '../../common/search-keywords.ts'
import type { BookmarkId } from '../../store/init-state'
import type { TreeDragItem } from './tree-list-drop'
import type { TreeRowItem } from './tree-list-rows'

type ItemDrag = DragEvent<globalThis.HTMLDivElement>
type DragHandler = (event: ItemDrag, item: TreeDragItem) => void

export interface TreeItemHandlers {
  onSelect: (id: BookmarkId, isGroup: boolean) => void
  handleDoubleClick: (id: BookmarkId) => void
  onDragStart: DragHandler
  onDragEnter: DragHandler
  onDragOver: DragHandler
  onDragLeave: (event: ItemDrag) => void
  onDrop: DragHandler
}

type Props = TreeRowItem & TreeItemHandlers & {
  parentId: string
  ownerId?: BookmarkId
  staticList?: boolean
  selectedItemId?: BookmarkId
  rowSelected: boolean
  keyword: string
  indentCapped: boolean
  itemLevel?: unknown
  itemColor?: unknown
  itemIcon?: unknown
  itemDescription?: unknown
  itemLabel: string
  itemPath: string
}

function areEqual (prevProps: Props, nextProps: Props) {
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

function TreeListItem (props: Props) {
  // Keep imported IDs typed and intact. The DOM path is only a display
  // attribute and can contain '#' within an ID.
  const dragItem = { id: props.item.id, ownerId: props.ownerId, isGroup: props.isGroup }

  const onDragOver = (e: ItemDrag) => {
    props.onDragOver(e, dragItem)
  }

  const onDragStart = (e: ItemDrag) => {
    props.onDragStart(e, dragItem)
  }

  const onDragEnter = (e: ItemDrag) => {
    props.onDragEnter(e, dragItem)
  }

  const onDragLeave = (e: ItemDrag) => {
    props.onDragLeave(e)
  }

  const onDrop = (e: ItemDrag) => {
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
  const tag = !isGroup && (item.color || item.icon)
    ? createTitleTag({
      color: typeof item.color === 'string' ? item.color : undefined,
      icon: typeof item.icon === 'string' ? item.icon : undefined
    })
    : null
  const colorTag = isGroup && item.color
    ? (
      <span
        className='category-color-tag'
        style={{
          backgroundColor: item.color
        }}
      />
      )
    : null
  // a group shows its icon when it has one, and its colour square otherwise;
  // bookmarks go through createTitleTag above
  const groupTag = isGroup && (item.icon || item.color)
    ? (
      <ItemIcon
        icon={typeof item.icon === 'string' ? item.icon : undefined}
        color={item.color}
        size={12}
        fallback={colorTag}
      />
      )
    : null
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
  const titleHighlight = isGroup
    ? item.title || 'no title'
    : highlight(
      title,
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
    onDoubleClick: isGroup ? undefined : () => props.handleDoubleClick(item.id),
    onDragOver,
    onDragStart,
    onDragEnter,
    onDragLeave,
    onDrop
  }
  const titleProps = {
    className: 'tree-item-title',
    onClick: () => props.onSelect(item.id, isGroup),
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
        <span className='elli'>{titleHighlight}</span>
      </div>
    </div>
  )
}

export default memo(TreeListItem, areEqual)
