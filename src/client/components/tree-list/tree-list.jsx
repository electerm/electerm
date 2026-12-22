/**
 * tree list for bookmarks
 */

import React from 'react'
import { Component } from 'manate/react/class-components'
import { LoadingOutlined } from '@ant-design/icons'
import { uniq, filter, pick } from 'lodash-es'
import {
  defaultBookmarkGroupId,
  settingMap,
  treeSortLsKey
} from '../../common/constants'
import { getItemJSON, setItemJSON } from '../../common/safe-local-storage'
import findParentBySel from '../../common/find-parent'
import { groupDropRules, resolveTreeDrop, applyTreeDrop } from './tree-list-drop.js'
import copy from 'json-deep-copy'
import NewButtonsGroup from './bookmark-toolbar'
import findBookmarkGroupId from '../../common/find-bookmark-group-id'
import getInitItem from '../../common/init-setting-item'
import uid from '../../common/uid'
import { action } from 'manate'
import './tree-list.styl'
import TreeListRow from './tree-list-row'
import { BookmarkModes, BookmarkFilters, bmLabel } from './bookmark-modes'
import { readBookmarkView, updateBookmarkView, viewEvent } from '../../common/bookmark-view'
import './bookmark-view.styl'
import TreeSearch from './tree-search'
import VirtualTreeList from './virtual-tree-list'
import { buildVisibleTreeRows, getRowKey } from './tree-list-rows'
import { treeRowHeight } from './tree-list-layout'

const GroupDialog = React.lazy(() => import('./group-dialog'))
let sidebarScroll = 0

const treeDragType = 'application/x-electerm-tree-item'

export default class ItemListTree extends Component {
  constructor (props) {
    super(props)
    this.state = {
      ready: false,
      keyword: '',
      groupDialog: null,
      view: readBookmarkView(),
      filter: 'all',
      selectedRowKey: '',
      sort: getItemJSON(treeSortLsKey, null)
    }
    this.listRef = React.createRef()
  }

  get workspace () {
    return this.props.workspace || !this.props.staticList
  }

  get rowHeight () {
    return this.workspace ? (this.state.view.compact ? 32 : 46) : treeRowHeight
  }

  handleView = event => this.setState({ view: event.detail })

  handleScroll = event => {
    if (this.props.workspace && !this.state.keyword && this.state.filter === 'all') sidebarScroll = event.currentTarget.scrollTop
  }

  componentDidMount () {
    if (this.workspace) {
      window.addEventListener(viewEvent, this.handleView)
      window.addEventListener('keydown', this.handleSearchShortcut)
    }
    this.timer = setTimeout(() => {
      this.setState({
        ready: true
      }, () => {
        if (this.props.workspace && this.listRef.current) this.listRef.current.scrollTop = sidebarScroll
      })
    }, 0)
  }

  handleSearchShortcut = e => {
    if (!e.metaKey || e.key.toLowerCase() !== 'k' || e.altKey || e.shiftKey) return
    if (this.state.groupDialog || (this.props.staticList && window.store.showModal)) return
    const input = this.listRef.current?.parentElement.querySelector('.bm-search input')
    if (input?.offsetWidth) {
      e.preventDefault()
      input.focus()
      input.select()
    }
  }

  componentWillUnmount () {
    window.removeEventListener('keydown', this.handleSearchShortcut)
    window.removeEventListener(viewEvent, this.handleView)
    clearTimeout(this.timer)
  }

  scrollTreeToTop = () => {
    const listWrap = this.listRef.current
    if (listWrap) {
      listWrap.scrollTop = 0
    }
  }

  onCancelMoveItem = () => {
    this.setState({
      openMoveModal: false,
      moveItem: null,
      moveItemIsGroup: false
    })
  }

  onExpandKey = group => {
    const {
      expandedKeys
    } = window.store
    expandedKeys.push(group.id)
  }

  onUnExpandKey = group => {
    const {
      expandedKeys
    } = window.store
    const index = expandedKeys.findIndex(
      d => d === group.id
    )
    if (index < 0) {
      return
    }
    expandedKeys.splice(index, 1)
  }

  handleChange = value => {
    const keyword = value.trim()
    if (keyword && !this.state.keyword) this.beforeSearch = this.listRef.current?.scrollTop || 0
    this.setState({ keyword, selectedRowKey: '' }, () => {
      if (this.listRef.current) this.listRef.current.scrollTop = keyword ? 0 : this.beforeSearch || 0
    })
  }

  handleFilter = filter => {
    this.beforeSearch = 0
    this.setState({ filter, selectedRowKey: '' }, this.scrollTreeToTop)
  }

  beforeLeave = fn => this.props.beforeLeave ? this.props.beforeLeave(fn) : fn()

  handleSwitch = () => {
    const { store } = window
    if (this.props.staticList) {
      const row = this.getVisibleTreeData().rows.find(r => !r.isGroup && r.key === this.state.selectedRowKey)
      const item = row?.item || this.props.bookmarksMap.get(this.props.activeItemId) || this.props.bookmarks[0]
      if (item) store.openBookmarkEdit(item)
      else store.onNewSsh()
      store.settingMobileView = 'menu'
    } else {
      this.beforeLeave(() => {
        store.hideSettingModal()
        store.handleSidebarPanelTab('bookmarks')
        store.setOpenedSideBar('bookmarks')
      })
    }
  }

  handleFavorite = id => {
    const { favorites } = readBookmarkView()
    updateBookmarkView({ favorites: favorites.includes(id) ? favorites.filter(i => i !== id) : [...favorites, id] })
  }

  handleSortChange = sort => {
    setItemJSON(treeSortLsKey, sort)
    this.setState({ sort })
  }

  // arrow keys / enter while the search box has focus: only the matching rows
  // are in play
  handleKeyDown = (e) => {
    const { keyword } = this.state
    if (!keyword || e.nativeEvent.isComposing) return
    this.handleRowKeyDown(e, true)
  }

  // the same keys once the list itself has focus (a click anywhere in it gives
  // it focus), now over every visible row, categories included
  handleListKeyDown = (e) => {
    // Keep keyboard navigation out of interactive controls.
    const { tagName, isContentEditable } = e.target
    if (
      tagName === 'INPUT' ||
      tagName === 'TEXTAREA' ||
      tagName === 'SELECT' ||
      tagName === 'BUTTON' ||
      isContentEditable
    ) {
      return
    }
    this.handleRowKeyDown(e, false)
  }

  handleRowKeyDown = (e, matchesOnly) => {
    // Typing will filter the tree on change. Don't scan the previous query too.
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return
    const { rows, matchedRowKeys } = this.getVisibleTreeData()
    const rowKeys = matchesOnly ? matchedRowKeys : rows.map(row => row.key)
    if (!rowKeys.length) {
      return
    }

    const { selectedRowKey } = this.state
    const currentIndex = rowKeys.indexOf(selectedRowKey)

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const nextIndex = (currentIndex + 1) % rowKeys.length
      const rowKey = rowKeys[nextIndex]
      this.setState({ selectedRowKey: rowKey })
      this.scrollRowIntoView(rows, rowKey)
      return
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      const nextIndex = currentIndex <= 0 ? rowKeys.length - 1 : currentIndex - 1
      const rowKey = rowKeys[nextIndex]
      this.setState({ selectedRowKey: rowKey })
      this.scrollRowIntoView(rows, rowKey)
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      // nothing selected yet: enter acts on the first row
      const rowKey = currentIndex >= 0
        ? rowKeys[currentIndex]
        : rowKeys[0]
      this.activateRow(
        rows.find(item => item.key === rowKey)
      )
    }
  }

  // enter on a category toggles it, exactly like a click on the row does; enter
  // on a bookmark opens it
  activateRow = row => {
    if (!row) {
      return
    }
    if (row.isGroup) {
      const func = this.props.expandedKeys.includes(row.item.id)
        ? this.onUnExpandKey
        : this.onExpandKey
      func({ id: row.item.id })
      return
    }
    if (row.item.id) {
      // Enter is a deliberate activation, so it opens the bookmark even when
      // doubleClickToOpenBookmark makes a single click only mark the row. The
      // settings bookmarks tab passes no onDoubleClickItem, so there Enter
      // still selects for editing, exactly like a click.
      this.selectBookmarkById(row.item.id, this.props.onDoubleClickItem)
    }
  }

  scrollRowIntoView = (rows, rowKey) => {
    const listWrap = this.listRef.current
    if (!listWrap) {
      return
    }
    const rowIndex = rows.findIndex(row => row.key === rowKey)
    if (rowIndex < 0) {
      return
    }
    const rowTop = rowIndex * this.rowHeight
    const rowBottom = rowTop + this.rowHeight
    const viewportTop = listWrap.scrollTop
    const viewportBottom = viewportTop + listWrap.clientHeight

    if (rowTop < viewportTop) {
      listWrap.scrollTop = rowTop
    } else if (rowBottom > viewportBottom) {
      listWrap.scrollTop = rowBottom - listWrap.clientHeight
    }
  }

  getVisibleTreeData = () => {
    const { sort, view, filter } = this.state
    const recent = filter === 'recent' ? (window.store.config.disableConnectionHistory ? [] : view.recent) : null
    return buildVisibleTreeRows({
      workspace: this.workspace,
      filterIds: filter === 'all' ? null : new Set(recent || view.favorites),
      recent,
      bookmarkGroups: this.props.bookmarkGroups,
      bookmarkGroupTree: this.props.bookmarkGroupTree,
      bookmarksMap: this.props.bookmarksMap,
      expandedKeys: this.props.expandedKeys,
      keyword: this.state.keyword,
      sortTitle: sort?.field === 'title' ? sort.dir : null,
      sortHost: sort?.field === 'host' ? sort.dir : null
    })
  }

  openMoveModal = (e, item, isGroup) => {
    e.stopPropagation()
    window.store.storeAssign({
      openMoveModal: true,
      moveItem: item,
      moveItemIsGroup: isGroup
    })
  }

  handleNewBookmark = () => {
    if (this.props.staticList) return window.store.onNewSsh()
    this.beforeLeave(() => this.props.onClickItem(getInitItem([], settingMap.bookmarks)))
  }

  handleNewBookmarkGroup = () => this.setState({ groupDialog: {} })

  handleGroupClose = id => {
    if (id == null) return this.setState({ groupDialog: null })
    this.setState({ groupDialog: null, keyword: '', filter: 'all', selectedRowKey: getRowKey(id, true) }, () => {
      this.scrollRowIntoView(this.getVisibleTreeData().rows, getRowKey(id, true))
    })
  }

  del = (item, e) => {
    e.stopPropagation()
    const { store } = window
    if (item.bookmarkIds) {
      return store.delBookmarkGroup(item)
    }
    store.onDelItem(item, this.props.type)
    store.delItem(item, this.props.type)
  }

  onSelect = (
    e
  ) => {
    const id = e.currentTarget.getAttribute('data-item-id')
    const isGroup = e.currentTarget.getAttribute('data-is-group') === 'true'
    // let the arrow keys carry on from the row that was just clicked
    this.setState({
      selectedRowKey: getRowKey(id, isGroup)
    })
    const { store } = window
    if (isGroup) {
      store.storeAssign({
        currentBookmarkGroupId: id
      })
      const func = this.props.expandedKeys.includes(id)
        ? this.onUnExpandKey
        : this.onExpandKey
      func({ id })
    } else {
      this.selectBookmarkById(id)
    }
  }

  // `act` overrides what a selection does; only the Enter path passes it, so a
  // click keeps whatever meaning the consumer gave onClickItem.
  selectBookmarkById = (id, act) => {
    if (!this.props.staticList && id !== this.props.activeItemId) {
      return this.beforeLeave(() => this.selectItem(id, act))
    }
    this.selectItem(id, act)
  }

  selectItem = (id, act) => {
    const { store } = window
    store.storeAssign({
      currentBookmarkGroupId: findBookmarkGroupId(store.bookmarkGroups, id)
    })
    const { bookmarks } = this.props
    const bookmark = bookmarks.find(
      d => d.id === id
    )
    if (bookmark) {
      (act || this.props.onClickItem)(bookmark)
    }
  }

  handleDoubleClick = (e) => {
    // only the static list (the sidebar) passes this, so the bookmark edit page
    // keeps its single click to select behaviour
    const { onDoubleClickItem, bookmarks } = this.props
    if (!onDoubleClickItem) {
      return
    }
    const item = findParentBySel(e.target, '.tree-item')
    // a group toggles on a single click, so a double click would just toggle it
    // twice and land back where it started
    if (!item || item.getAttribute('data-is-group') === 'true') {
      return
    }
    const bookmark = bookmarks.find(
      d => d.id === item.getAttribute('data-item-id')
    )
    if (bookmark) {
      onDoubleClickItem(bookmark)
    }
  }

  renderSearch = () => {
    return (
      <div className='pd1y bm-search'>
        <TreeSearch
          onSearch={this.handleChange}
          keyword={this.state.keyword}
          autoFocus={this.props.autoFocus}
          onKeyDown={this.handleKeyDown}
          sort={this.state.sort}
          onSortChange={this.handleSortChange}
        />
      </div>
    )
  }

  editItem = (e, item, isGroup) => {
    e.stopPropagation()
    if (isGroup) this.setState({ groupDialog: { item } })
    else window.store.openBookmarkEdit(item)
  }

  addSubCat = (e, parent) => this.setState({ groupDialog: { parent } })

  openAll = (item) => {
    window.store.openAllBookmarkInCategory(item, this.props.panel)
  }

  onDragStart = (e, source) => {
    // The browser protects getData() during dragover, so keep the source
    // available to this tree while it previews the drop.
    this.dragItem = source
    this.dropRules = source.isGroup ? groupDropRules(window.store.bookmarkGroupTree, source.id) : null
    e.dataTransfer.setData(treeDragType, this.dragItem.id)
    e.dataTransfer.effectAllowed = 'move'
  }

  getDrop = (e, target) => {
    if (!this.dragItem || !e.dataTransfer.types.includes(treeDragType)) {
      return null
    }
    // A sync or import may have changed the graph since dragstart.
    if (e.type === 'drop' && this.dragItem.isGroup) {
      this.dropRules = groupDropRules(window.store.bookmarkGroupTree, this.dragItem.id)
    }
    const { top, height } = e.currentTarget.getBoundingClientRect()
    return resolveTreeDrop(
      this.dragItem,
      target,
      (e.clientY - top) / height,
      defaultBookmarkGroupId,
      this.dropRules
    )
  }

  clearDropIndicator = () => {
    this.dropTarget?.classList.remove('dnd-before', 'dnd-after', 'dnd-inside')
    this.dropTarget = null
  }

  onDragOver = (e, target) => {
    const drop = this.getDrop(e, target)
    this.clearDropIndicator()
    if (!this.dragItem) return
    e.preventDefault()
    e.dataTransfer.dropEffect = drop ? 'move' : 'none'
    if (!drop) return
    this.dropTarget = e.currentTarget
    this.dropTarget.classList.add('dnd-' + drop.position)
  }

  onDragEnter = this.onDragOver

  onDragLeave = e => {
    if (this.dropTarget === e.currentTarget && !e.currentTarget.contains(e.relatedTarget)) {
      this.clearDropIndicator()
    }
  }

  handleDragEnd = () => {
    this.clearDropIndicator()
    this.dragItem = null
    this.dropRules = null
  }

  onDrop = action((e, target) => {
    e.preventDefault()
    const drop = this.getDrop(e, target)
    this.handleDragEnd()
    if (!drop || !applyTreeDrop(window.store.bookmarkGroups, drop)) return
    // A manual bookmark order takes precedence over the toolbar sort.
    if (!drop.source.isGroup) this.handleSortChange(null)
  })

  duplicateItem = (e, item) => {
    e.stopPropagation()
    this.beforeLeave(() => this.duplicate(item))
  }

  duplicate = item => {
    const { addItem } = window.store
    const { bookmarkGroups } = this.props

    const newbookmark = copy(item)
    newbookmark.id = uid()
    const bookmarkWithSameTitle = this.findBookmarkByTitle(this.props.bookmarks, item)
    let deplicateIndex
    if (bookmarkWithSameTitle.length === 1) {
      deplicateIndex = 1
    } else {
      deplicateIndex = bookmarkWithSameTitle.length
    }
    newbookmark.title = item.title + '(' + deplicateIndex + ')'
    const categoryId = findBookmarkGroupId(bookmarkGroups, item.id)
    window.store.storeAssign({
      currentBookmarkGroupId: categoryId
    })
    // add bookmark to store
    addItem(newbookmark, settingMap.bookmarks)
    // update bookmark groups
    this.updateBookmarkGroups(
      newbookmark,
      categoryId
    )
    this.props.onClickItem(newbookmark)
  }

  updateBookmarkGroups = (bookmark, categoryId) => {
    const {
      bookmarkGroups
    } = window.store
    let index = bookmarkGroups.findIndex(
      bg => bg.id === categoryId
    )
    if (index < 0) {
      index = bookmarkGroups.findIndex(
        bg => bg.id === defaultBookmarkGroupId
      )
    }
    const bid = bookmark.id
    const bg = bookmarkGroups[index]
    if (!bg.bookmarkIds.includes(bid)) {
      bg.bookmarkIds.unshift(bid)
    }
    bg.bookmarkIds = uniq(bg.bookmarkIds)
    bookmarkGroups.forEach((bg, i) => {
      if (i === index) {
        return
      }
      bg.bookmarkIds = bg.bookmarkIds.filter(
        g => g !== bid
      )
    })
  }

  findBookmarkByTitle = (bookmarks, oldBookmark) => {
    return filter(bookmarks, bookmark => {
      return (bookmark.title || '').includes(oldBookmark.title) && bookmark.host === oldBookmark.host && bookmark.port === oldBookmark.port
    })
  }

  renderVirtualRow = row => {
    const { keyword } = this.state
    const { expandedKeys } = this.props
    return (
      <TreeListRow
        row={row}
        keyword={keyword}
        expanded={Boolean(keyword) || this.state.filter !== 'all' || expandedKeys.includes(row.item.id)}
        activeItemId={this.props.activeItemId}
        selectedRowKey={this.state.selectedRowKey}
        staticList={this.props.staticList}
        leftSidePanelWidth={this.props.leftSidePanelWidth}
        {...pick(
          this,
          [
            'del',
            'openAll',
            'openMoveModal',
            'editItem',
            'addSubCat',
            'onSelect',
            'duplicateItem',
            'onDragStart',
            'onDrop',
            'onDragEnter',
            'onDragLeave',
            'onDragOver'
          ]
        )}
        handleExpand={this.onExpandKey}
        handleUnExpand={this.onUnExpandKey}
        workspace={this.workspace}
        favorite={this.state.view.favorites.includes(row.item.id)}
        onFavorite={this.handleFavorite}
      />
    )
  }

  renderVirtualTreeContent = rows => (
    <VirtualTreeList items={rows} rowHeight={this.rowHeight} containerRef={this.listRef} renderItem={this.renderVirtualRow} />
  )

  handleExport = () => {
    document.querySelector('.download-bookmark-icon')?.click()
  }

  handleSshConfigs = () => {
    window.store.showSshConfigModal = true
  }

  renderNewButtons = () => {
    return (
      <NewButtonsGroup
        onNewBookmark={this.handleNewBookmark}
        onNewBookmarkGroup={this.handleNewBookmarkGroup}
        onExport={this.handleExport}
        onSshConfigs={this.handleSshConfigs}
        bookmarkGroups={this.props.bookmarkGroups}
        bookmarks={this.props.bookmarks}
      />
    )
  }

  render () {
    const { ready } = this.state
    if (!ready || this.props.initLoadingData) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const {
      type,
      staticList,
      listStyle = {}
    } = this.props
    const { rows, total } = this.getVisibleTreeData()
    const { view, groupDialog, filter, keyword } = this.state
    const mode = staticList ? 'bm-dial' : 'bm-edit'
    const theme = this.workspace ? 'bm-view ' + mode + (view.compact ? ' bm-compact' : '') : ''
    return (
      <div className={`tree-list item-type-${type} ${theme}`}>
        <div className='tree-list-header'>
          {this.workspace && (
            <BookmarkModes
              connect={!!staticList} doubleClick={!!this.props.onDoubleClickItem}
              onSwitch={this.handleSwitch} onNew={this.handleNewBookmark} onGroup={this.handleNewBookmarkGroup}
            >
              {!staticList && this.renderNewButtons()}
            </BookmarkModes>
          )}
          {this.renderSearch()}
          {this.workspace && (
            <BookmarkFilters
              filter={filter} onFilter={this.handleFilter} compact={view.compact}
              expanded={!!this.props.expandedKeys.length} locked={!!keyword || filter !== 'all'}
              history={!window.store.config.disableConnectionHistory}
            />
          )}
        </div>
        <div
          className='item-list-wrap'
          style={listStyle}
          ref={this.listRef}
          tabIndex={0}
          onKeyDown={this.handleListKeyDown}
          onScroll={this.handleScroll}
          onDragEnd={this.handleDragEnd}
          onDoubleClick={this.handleDoubleClick}
        >
          {this.renderVirtualTreeContent(rows)}
          {this.workspace && !rows.length && <div className='bm-empty'>{bmLabel('暂无匹配书签', 'No matching bookmarks')}</div>}
        </div>
        {this.workspace && (
          <div className='bm-footer'>
            <span>{total} {window.translate('bookmarks')}</span>
            <span>↑ ↓ ↵ {staticList ? window.translate('connect') : window.translate('edit')}</span>
          </div>
        )}
        {groupDialog && (
          <React.Suspense fallback={<LoadingOutlined />}>
            <GroupDialog request={groupDialog} onClose={this.handleGroupClose} />
          </React.Suspense>
        )}
      </div>
    )
  }
}
