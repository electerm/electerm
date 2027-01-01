/**
 * Shared settings list, extended by the individual tab lists.
 */
import ListItemActions from '../common/list-item-actions'
import React from 'react'
import { CloseOutlined, EditOutlined, LoadingOutlined } from '@ant-design/icons'
import { Popconfirm } from 'antd'
import Search from '../common/search'
import createName, { createTitleTag } from '../../common/create-title'
import classnames from 'classnames'
import { noop } from 'lodash-es'
import highlight from '../common/highlight'
import { staticNewItemTabs, undeletableIds } from '../../common/constants'
import getInitItem from '../../common/init-setting-item'
import type { ClientStore, NewAIConfig } from '../../types/platform'
import type { DataId, Identified } from '../../common/bookmark-types'
import type { Bookmark } from '../../store/init-state'

const e = window.translate

type ListType = 'bookmarks' | 'profiles' | 'aiConfigs' | 'terminalThemes' | 'quickCommands' | 'triggers'
type Row<T extends ListType = ListType> = (ClientStore[T][number] | (
  T extends 'aiConfigs' ? NewAIConfig & { id?: never } : never
)) & Parameters<typeof createTitleTag>[0]

function isBookmark (item: Row, type: ListType): item is Bookmark {
  return type === 'bookmarks' && item.id !== undefined
}

type Rows<T extends ListType> = { type: T, list?: readonly ClientStore[T][number][] }

// The JS lists inherit their component props as well as the shared rendering.
type ItemListProps = {
  store: ClientStore
  activeItemId?: DataId
  onClickItem(item: Row, type?: ListType): void
  listStyle?: React.CSSProperties
  shouldConfirmDel?: boolean
  staticList?: boolean
} & (
  | Rows<'bookmarks'>
  | Rows<'triggers'>
  | Rows<'profiles'> & { quickCommandId?: DataId }
  | Rows<'quickCommands'> & {
    quickCommandId?: DataId
    groupByLabel?: boolean
    collapsedLabels?: readonly string[]
  }
  | Rows<'terminalThemes'> & {
    active?: ClientStore['terminalThemes'][number]
    favoriteIds?: readonly DataId[]
  }
  | Rows<'aiConfigs'> & {
    appliedId?: DataId
    onApply?: (id: DataId) => void
    setSelection?: (item: ClientStore['aiConfigs'][number] | NewAIConfig) => void
  }
)

interface ItemListState {
  keyword: string
  ready: boolean
  labels: string[]
  tab?: string
  filters?: string[]
  page: number
  pageSize: number
}

type ListProps<T extends ListType> = Extract<ItemListProps, { type: T }> & { type: T, list?: readonly ClientStore[T][number][] }

export default class ItemList<T extends ListType = ListType>
  extends React.PureComponent<ListProps<T>, ItemListState> {
  declare private timer?: ReturnType<typeof setTimeout>
  declare renderTransport?: () => React.ReactNode
  declare renderLabels?: () => React.ReactNode
  declare renderList?: (list: readonly Row<T>[]) => React.ReactNode

  state: ItemListState = {
    keyword: '',
    ready: false,
    labels: [],
    page: 1,
    pageSize: 10
  }

  componentDidMount () {
    this.timer = setTimeout(() => {
      this.setState({
        ready: true
      })
    }, 0)
  }

  componentWillUnmount () {
    clearTimeout(this.timer)
  }

  handleChange = (e: React.ChangeEvent<globalThis.HTMLInputElement>) => {
    this.setState({
      page: 1,
      keyword: e.target.value
    })
  }

  del = (item: Identified, e?: React.MouseEvent) => {
    e?.stopPropagation()
    this.props.store.delItem(item, this.props.type)
  }

  editItem = (e: React.MouseEvent, item: Bookmark) => {
    e.stopPropagation()
    this.props.store.openBookmarkEdit(item)
  }

  renderSearch = () => {
    return (
      <div className='pd1y'>
        <Search
          onChange={this.handleChange}
          value={this.state.keyword}
        />
      </div>
    )
  }

  renderDelBtn = (item: Row) => {
    if (!item.id || undeletableIds.has(item.id)) {
      return null
    }
    const { shouldConfirmDel } = this.props
    const icon = (
      <CloseOutlined
        title={e('del')}
        className='pointer list-item-remove'
        onClick={
          shouldConfirmDel
            ? noop
            : e => this.del(item, e)
        }
      />
    )
    if (shouldConfirmDel) {
      return (
        <Popconfirm
          title={e('del') + '?'}
          onConfirm={e => this.del(item, e)}
          okText={e('del')}
          cancelText={e('cancel')}
          placement='top'
        >
          {icon}
        </Popconfirm>
      )
    }
    return icon
  }

  renderNewItem () {
    const { type } = this.props

    if (!staticNewItemTabs.has(type)) {
      return null
    }

    // Each new-item factory returns a draft for the current list.
    const newItem = getInitItem<[], T>([], type) as Row<T>
    return this.renderItem(newItem, -1)
  }

  renderItem = (item: Row<T>, i: number): React.ReactNode => {
    const { onClickItem, type, activeItemId } = this.props
    const { id } = item
    const title = createName(item)
    const tag = createTitleTag(item)
    const cls = classnames(
      'item-list-unit',
      {
        active: activeItemId === id
      }
    )
    const titleHighlight = highlight(
      title,
      this.state.keyword
    )
    const isGroup = false
    return (
      <div
        key={id}
        className={cls}
        onClick={() => onClickItem(item, type)}
      >
        <div
          title={title}
          className='elli pd1y pd2x list-item-title'
        >
          {tag}{titleHighlight || e('new')}
        </div>
        <ListItemActions>
          {this.renderDelBtn(item)}
          {this.renderEditBtn(item, isGroup)}
        </ListItemActions>
      </div>
    )
  }

  filter = (list: readonly Row<T>[]) => {
    const { keyword } = this.state
    return keyword
      ? list.filter(item => {
        return createName(item).toLowerCase().includes(keyword.toLowerCase())
      })
      : list
  }

  renderEditBtn = (item: Row, isGroup: boolean) => {
    if (
      !isBookmark(item, this.props.type) ||
      (this.props.staticList && isGroup) ||
      (!this.props.staticList && !isGroup)
    ) {
      return null
    }
    return (
      <EditOutlined
        title={e('edit')}
        onClick={(e) => this.editItem(e, item)}
      />
    )
  }

  render () {
    const { ready } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const {
      list: items = [],
      type,
      listStyle = {}
    } = this.props
    const list = this.filter(items)
    return (
      <div className={`item-list item-type-${type}`}>
        {this.renderTransport ? this.renderTransport() : null}
        {this.renderLabels ? this.renderLabels() : null}
        {this.renderSearch()}
        <div className='item-list-wrap' style={listStyle}>
          {this.renderNewItem()}
          {
            this.renderList
              ? this.renderList(list)
              : list.map(this.renderItem)
          }
        </div>
      </div>
    )
  }
}
