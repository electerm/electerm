/**
 * tree list for bookmarks
 */

import React from 'react'
import type { DataId, Identified } from '../../common/bookmark-types'
import type { Bookmark, StoredBookmarkGroup } from '../../store/init-state'
import type { BookmarkPanel } from '../../store/bookmark'
import type { ClientStore } from '../../types/platform'
import { normalizeIcon } from '../../common/icon-value.ts'
import { Component } from '@electerm/manate/react/class-components'
import { LoadingOutlined } from '@ant-design/icons'
import {
  maxBookmarkGroupTitleLength,
  defaultBookmarkGroupId,
  settingMap,
  treeSortLsKey
} from '../../common/constants'
import { getItemJSON, setItemJSON } from '../../common/safe-local-storage'
import createName from '../../common/create-title'
import { groupDropRules, resolveTreeDrop, applyTreeDrop, type TreeDragItem, type TreeDropRules } from './tree-list-drop.ts'
import copy from 'json-deep-copy'
import NewButtonsGroup from './bookmark-toolbar'
import findBookmarkGroupId, { assignBookmarkGroup } from '../../common/find-bookmark-group-id.ts'
import getInitItem from '../../common/init-setting-item'
import uid from '../../common/uid'
import { action as manateAction, type writeEmitter } from '@electerm/manate'
import './tree-list.styl'
import TreeListRow from './tree-list-row'
import TreeListEditorOverlay, { type TreeEditor } from './tree-list-editor-overlay.tsx'
import TreeSearch, { readTreeSort, type TreeSort } from './tree-search'
import VirtualTreeList from './virtual-tree-list'
import { buildVisibleTreeRows, getRowKey, type TreeRow } from './tree-list-rows'
import { getRandomDefaultColor } from '../../common/rand-hex-color.ts'
import {
  treeEditorRowHeight,
  treeGroupPaddingPx,
  treeIndentPx,
  treeRowHeight
} from './tree-list-layout'

const treeDragType = 'application/x-electerm-tree-item'

const action: typeof writeEmitter.action = manateAction
type Click = React.MouseEvent<globalThis.HTMLElement>
type Drag = React.DragEvent<globalThis.HTMLDivElement>
type TitleInput = React.ChangeEvent<globalThis.HTMLInputElement>
type TreeItem = Bookmark | StoredBookmarkGroup

interface TreeProps extends Pick<ClientStore,
  'bookmarkGroups' | 'bookmarks' | 'bookmarksMap' | 'expandedKeys' | 'leftSidePanelWidth' | 'initLoadingData'
> {
  type: 'bookmarks'
  staticList?: boolean
  activeItemId?: DataId
  panel?: BookmarkPanel
  autoFocus?: boolean
  listStyle?: React.CSSProperties
  onClickItem(item: Bookmark): void
  onDoubleClickItem?(item: Bookmark): void
}

interface State {
  ready: boolean
  keyword: string
  parentId: DataId
  showNewBookmarkGroupForm: boolean
  bookmarkGroupTitle: string
  bookmarkGroupColor: string
  bookmarkGroupIcon: string
  categoryTitle: string
  categoryColor: string
  categoryIcon: string
  categoryId: DataId
  selectedRowKey: string
  sort: TreeSort | null
}

export default class ItemListTree extends Component<TreeProps, State> {
  declare listRef: React.RefObject<globalThis.HTMLDivElement | null>
  declare timer?: ReturnType<typeof setTimeout>
  declare parentId?: DataId
  declare dragItem?: TreeDragItem | null
  dropRules: TreeDropRules | null = null
  declare dropTarget?: globalThis.HTMLElement | null

  constructor (props: TreeProps) {
    super(props)
    this.state = {
      ready: false,
      keyword: '',
      parentId: '',
      showNewBookmarkGroupForm: false,
      bookmarkGroupTitle: '',
      bookmarkGroupColor: '',
      bookmarkGroupIcon: '',
      categoryTitle: '',
      categoryColor: '',
      categoryIcon: '',
      categoryId: '',
      selectedRowKey: '',
      sort: readTreeSort(getItemJSON(treeSortLsKey, null))
    }
    this.listRef = React.createRef()
  }

  onSubmit = false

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

  scrollTreeToTop = () => {
    const listWrap = this.listRef.current
    if (listWrap) {
      listWrap.scrollTop = 0
    }
  }

  onExpandKey = (group: Identified) => {
    const {
      expandedKeys
    } = window.store
    expandedKeys.push(group.id)
    this.onExpand()
  }

  onUnExpandKey = (group: Identified) => {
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
    this.onExpand()
  }

  handleChange = (keyword: string) => {
    this.setState({
      keyword: keyword.trim(),
      selectedRowKey: ''
    })
  }

  handleSortChange = (sort: TreeSort | null) => {
    setItemJSON(treeSortLsKey, sort)
    this.setState({ sort })
  }

  // arrow keys / enter while the search box has focus: only the matching rows
  // are in play
  handleKeyDown = (e: React.KeyboardEvent<globalThis.HTMLInputElement>) => {
    const { keyword } = this.state
    if (!keyword) return
    this.handleRowKeyDown(e, true)
  }

  // the same keys once the list itself has focus (a click anywhere in it gives
  // it focus), now over every visible row, categories included
  handleListKeyDown = (e: React.KeyboardEvent<globalThis.HTMLDivElement>) => {
    // the inline category/group editor is rendered inside the list, typing in it
    // must never be read as navigation
    if (!(e.target instanceof globalThis.HTMLElement)) return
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

  handleRowKeyDown = (e: React.KeyboardEvent, matchesOnly: boolean) => {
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
  activateRow = (row?: TreeRow) => {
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

  scrollRowIntoView = (rows: readonly TreeRow[], rowKey: string) => {
    const listWrap = this.listRef.current
    if (!listWrap) {
      return
    }
    const rowIndex = rows.findIndex(row => row.key === rowKey)
    if (rowIndex < 0) {
      return
    }
    const rowTop = rowIndex * treeRowHeight
    const rowBottom = rowTop + treeRowHeight
    const viewportTop = listWrap.scrollTop
    const viewportBottom = viewportTop + listWrap.clientHeight

    if (rowTop < viewportTop) {
      listWrap.scrollTop = rowTop
    } else if (rowBottom > viewportBottom) {
      listWrap.scrollTop = rowBottom - listWrap.clientHeight
    }
  }

  getVisibleTreeData = () => {
    const sort = this.state.sort
    // store.config returns a deep copy. Share one snapshot for this search.
    let titleConfig: ClientStore['config'] | undefined
    return buildVisibleTreeRows({
      bookmarkGroups: this.props.bookmarkGroups,
      defaultBookmarkGroupId,
      getBookmarkTitle: item => {
        titleConfig ??= window.store.config
        return createName(item, true, titleConfig)
      },
      bookmarksMap: this.props.bookmarksMap,
      expandedKeys: this.props.expandedKeys,
      keyword: this.state.keyword,
      sortTitle: sort?.field === 'title' ? sort.dir : null,
      sortHost: sort?.field === 'host' ? sort.dir : null
    })
  }

  handleCancelNew = () => {
    this.setState({
      showNewBookmarkGroupForm: false,
      bookmarkGroupTitle: '',
      bookmarkGroupColor: '',
      bookmarkGroupIcon: ''
    })
  }

  handleCancelEdit = () => {
    this.setState({
      categoryId: '',
      categoryTitle: '',
      categoryColor: '',
      categoryIcon: ''
    })
  }

  handleChangeEdit = (e: TitleInput) => {
    let { value } = e.target
    if (value.length > maxBookmarkGroupTitleLength) {
      value = value.slice(0, maxBookmarkGroupTitleLength)
    }
    this.setState({
      categoryTitle: value
    })
  }

  handleSubmitEdit = () => {
    const {
      categoryTitle,
      categoryColor,
      categoryIcon,
      categoryId
    } = this.state
    if (!categoryTitle) {
      return
    }
    const { bookmarkGroups } = window.store
    const obj = bookmarkGroups.find(
      (bg): bg is StoredBookmarkGroup => typeof bg !== 'string' && bg.id === categoryId
    )
    if (!obj) {
      return this.handleCancelEdit()
    }
    obj.title = categoryTitle
    if (categoryColor) {
      obj.color = categoryColor
    }
    // unlike the colour, the icon has to be removable: the picker's default
    // button sets it back to an empty value
    if (categoryIcon) {
      obj.icon = categoryIcon
    } else {
      delete obj.icon
    }
    this.setState({
      categoryId: ''
    })
  }

  openMoveModal = (e: Click, item: TreeItem, isGroup: boolean) => {
    e.stopPropagation()
    window.store.storeAssign({
      openMoveModal: true,
      moveItem: item,
      moveItemIsGroup: isGroup
    })
  }

  handleChangeBookmarkGroupTitle = (e: TitleInput) => {
    let { value } = e.target
    if (value.length > maxBookmarkGroupTitleLength) {
      value = value.slice(0, maxBookmarkGroupTitleLength)
    }
    this.setState({
      bookmarkGroupTitle: value
    })
  }

  handleChangeBookmarkGroupColor = (color: string) => {
    this.setState({
      bookmarkGroupColor: color
    })
  }

  handleChangeBookmarkGroupIcon = (icon: string) => {
    this.setState({
      bookmarkGroupIcon: icon
    })
  }

  handleChangeCategoryColor = (color: string) => {
    this.setState({
      categoryColor: color
    })
  }

  handleChangeCategoryIcon = (icon: string) => {
    this.setState({
      categoryIcon: icon
    })
  }

  handleNewBookmark = () => {
    this.props.onClickItem(getInitItem([], settingMap.bookmarks))
  }

  handleSubmit = () => {
    if (this.onSubmit) {
      return
    }
    if (this.state.parentId) {
      return this.handleSubmitSub()
    }
    this.onSubmit = true
    this.setState({
      showNewBookmarkGroupForm: false
    }, () => {
      this.onSubmit = false
      const newGroup: StoredBookmarkGroup = {
        id: uid(),
        title: this.state.bookmarkGroupTitle,
        bookmarkIds: []
      }
      if (this.state.bookmarkGroupColor) {
        newGroup.color = this.state.bookmarkGroupColor
      }
      if (this.state.bookmarkGroupIcon) {
        newGroup.icon = this.state.bookmarkGroupIcon
      }
      window.store.addBookmarkGroup(newGroup)
    })
  }

  handleSubmitSub = () => {
    if (this.onSubmit) {
      return
    }
    this.onSubmit = true
    this.parentId = this.state.parentId
    this.setState({
      showNewBookmarkGroupForm: false,
      parentId: ''
    }, this.afterSubmitSub)
  }

  afterSubmitSub = action(() => {
    const id = this.parentId
    this.onSubmit = false
    const { bookmarkGroups } = window.store
    const newCat: StoredBookmarkGroup = {
      id: uid(),
      title: this.state.bookmarkGroupTitle,
      level: 2,
      bookmarkIds: []
    }
    if (this.state.bookmarkGroupColor) {
      newCat.color = this.state.bookmarkGroupColor
    }
    if (this.state.bookmarkGroupIcon) {
      newCat.icon = this.state.bookmarkGroupIcon
    }
    bookmarkGroups.unshift(newCat)
    const cat = bookmarkGroups.find(
      (d): d is StoredBookmarkGroup => typeof d !== 'string' && d.id === id
    )
    if (!cat) {
      return
    }
    cat.bookmarkGroupIds = [
      ...(cat.bookmarkGroupIds || []),
      newCat.id
    ]
  })

  handleNewBookmarkGroup = () => {
    this.setState({
      showNewBookmarkGroupForm: true,
      bookmarkGroupTitle: '',
      bookmarkGroupColor: getRandomDefaultColor(),
      bookmarkGroupIcon: '',
      parentId: ''
    }, this.scrollTreeToTop)
  }

  del = (item: TreeItem, e?: Click) => {
    e?.stopPropagation()
    const { store } = window
    if ('bookmarkIds' in item && item.bookmarkIds) {
      return store.delBookmarkGroup(item)
    }
    store.onDelItem(item, this.props.type)
    store.delItem(item, this.props.type)
  }

  closeNewGroupForm = () => {
    this.setState({
      showNewBookmarkGroupForm: false,
      parentId: ''
    })
  }

  onExpand = () => {
    this.closeNewGroupForm()
  }

  onSelect = (id: DataId, isGroup: boolean) => {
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
  selectBookmarkById = (id: DataId, act?: TreeProps['onDoubleClickItem']) => {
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

  handleDoubleClick = (id: DataId) => {
    // Read the latest bookmark by its original typed ID, even for a memoized row.
    if (this.props.onDoubleClickItem) this.selectBookmarkById(id, this.props.onDoubleClickItem)
  }

  renderSearch = () => {
    return (
      <div className='pd1y'>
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

  editItem = (e: Click, ...[item, isGroup]: [StoredBookmarkGroup, true] | [Bookmark, false]) => {
    e.stopPropagation()
    if (isGroup) {
      this.setState({
        categoryTitle: '' + item.title,
        categoryColor: typeof item.color === 'string' ? item.color : '',
        categoryIcon: normalizeIcon(item.icon),
        categoryId: item.id
      })
    } else {
      window.store.openBookmarkEdit(item)
    }
  }

  addSubCat = (e: Click, item: Identified) => {
    this.setState(old => {
      return {
        showNewBookmarkGroupForm: true,
        parentId: item.id,
        bookmarkGroupTitle: '',
        bookmarkGroupColor: getRandomDefaultColor(),
        bookmarkGroupIcon: ''
      }
    })
    window.store.expandedKeys.push(item.id)
  }

  openAll = (item: Identified) => {
    window.store.openAllBookmarkInCategory(item, this.props.panel)
  }

  onDragStart = (e: Drag, source: TreeDragItem) => {
    // The browser protects getData() during dragover, so keep the source
    // available to this tree while it previews the drop.
    this.dragItem = source
    this.dropRules = source.isGroup ? groupDropRules(window.store.bookmarkGroupTree, source.id) : null
    e.dataTransfer.setData(treeDragType, String(source.id))
    e.dataTransfer.effectAllowed = 'move'
  }

  getDrop = (e: Drag, target: TreeDragItem) => {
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

  onDragOver = (e: Drag, target: TreeDragItem) => {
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

  onDragLeave = (e: Drag) => {
    if (this.dropTarget === e.currentTarget && (!(e.relatedTarget instanceof globalThis.Node) || !e.currentTarget.contains(e.relatedTarget))) {
      this.clearDropIndicator()
    }
  }

  handleDragEnd = () => {
    this.clearDropIndicator()
    this.dragItem = null
    this.dropRules = null
  }

  onDrop = action((e: Drag, target: TreeDragItem) => {
    e.preventDefault()
    const drop = this.getDrop(e, target)
    this.handleDragEnd()
    if (!drop || !applyTreeDrop(window.store.bookmarkGroups, drop)) return
    // A manual bookmark order takes precedence over the toolbar sort.
    if (!drop.source.isGroup) this.handleSortChange(null)
  })

  duplicateItem = (e: Click, item: Bookmark) => {
    e.stopPropagation()
    const { store } = window
    const { bookmarkGroups } = store
    if (!bookmarkGroups.every(group => typeof group !== 'string')) return

    const newbookmark = copy(item)
    newbookmark.id = uid()
    const title = String(item.title)
    let count = 0
    for (const bookmark of this.props.bookmarks) {
      if (bookmark.host === item.host && bookmark.port === item.port &&
        (bookmark.title || '').includes(title)) count++
    }
    newbookmark.title = title + '(' + count + ')'
    const categoryId = findBookmarkGroupId(bookmarkGroups, item.id)
    window.store.storeAssign({
      currentBookmarkGroupId: categoryId
    })
    store.addItem(newbookmark, settingMap.bookmarks)
    assignBookmarkGroup(bookmarkGroups, newbookmark.id, categoryId, store.createDefaultBookmarkGroup)
    this.props.onClickItem(newbookmark)
  }

  // The virtual list calls renderVirtualRow for every visible row on scroll.
  // Reuse this bundle of stable callbacks across rows and renders.
  private readonly rowHandlers = {
    del: this.del,
    openAll: this.openAll,
    openMoveModal: this.openMoveModal,
    editItem: this.editItem,
    addSubCat: this.addSubCat,
    onSelect: this.onSelect,
    handleDoubleClick: this.handleDoubleClick,
    duplicateItem: this.duplicateItem,
    onDragStart: this.onDragStart,
    onDrop: this.onDrop,
    onDragEnter: this.onDragEnter,
    onDragLeave: this.onDragLeave,
    onDragOver: this.onDragOver
  }

  renderVirtualRow = (row: TreeRow, editor: TreeEditor | null) => {
    const { keyword } = this.state
    const { expandedKeys } = this.props
    return (
      <TreeListRow
        row={row}
        keyword={keyword}
        expanded={Boolean(keyword) || expandedKeys.includes(row.item.id)}
        activeItemId={this.props.activeItemId}
        selectedRowKey={this.state.selectedRowKey}
        staticList={this.props.staticList}
        leftSidePanelWidth={this.props.leftSidePanelWidth}
        {...this.rowHandlers}
        handleExpand={this.onExpandKey}
        handleUnExpand={this.onUnExpandKey}
        isHidden={editor?.hideRowKey === row.key}
      />
    )
  }

  getEditorOverlayState = (rows: readonly TreeRow[]): TreeEditor | null => {
    const {
      categoryColor,
      categoryIcon,
      categoryId,
      categoryTitle,
      bookmarkGroupColor,
      bookmarkGroupIcon,
      bookmarkGroupTitle,
      parentId,
      showNewBookmarkGroupForm
    } = this.state

    if (categoryId) {
      const rowIndex = rows.findIndex(row => row.isGroup && row.item.id === categoryId)
      if (rowIndex < 0) {
        return null
      }
      const row = rows[rowIndex]
      return {
        top: rowIndex * treeRowHeight,
        // same capped offset as the row it edits (tree-list-layout.ts)
        left: treeGroupPaddingPx(row.depth),
        title: categoryTitle,
        color: categoryColor,
        icon: categoryIcon,
        handleTitleChange: this.handleChangeEdit,
        handleColorChange: this.handleChangeCategoryColor,
        handleIconChange: this.handleChangeCategoryIcon,
        handleSubmit: this.handleSubmitEdit,
        handleCancel: this.handleCancelEdit,
        selectall: true,
        hideRowKey: row.key
      }
    }

    if (!showNewBookmarkGroupForm) {
      return null
    }

    if (!parentId) {
      return {
        top: 0,
        left: 0,
        title: bookmarkGroupTitle,
        color: bookmarkGroupColor,
        icon: bookmarkGroupIcon,
        handleTitleChange: this.handleChangeBookmarkGroupTitle,
        handleColorChange: this.handleChangeBookmarkGroupColor,
        handleIconChange: this.handleChangeBookmarkGroupIcon,
        handleSubmit: this.handleSubmit,
        handleCancel: this.handleCancelNew,
        insertionGap: {
          index: 0,
          height: treeEditorRowHeight
        }
      }
    }

    const parentIndex = rows.findIndex(row => row.isGroup && row.item.id === parentId)
    if (parentIndex < 0) {
      return null
    }
    const parentRow = rows[parentIndex]
    return {
      top: (parentIndex + 1) * treeRowHeight,
      left: treeIndentPx(parentRow.depth),
      title: bookmarkGroupTitle,
      color: bookmarkGroupColor,
      icon: bookmarkGroupIcon,
      handleTitleChange: this.handleChangeBookmarkGroupTitle,
      handleColorChange: this.handleChangeBookmarkGroupColor,
      handleIconChange: this.handleChangeBookmarkGroupIcon,
      handleSubmit: this.handleSubmit,
      handleCancel: this.handleCancelNew,
      insertionGap: {
        index: parentIndex + 1,
        height: treeEditorRowHeight
      }
    }
  }

  renderVirtualTreeContent = (rows: TreeRow[], editor: TreeEditor | null) => {
    return (
      <VirtualTreeList
        items={rows}
        rowHeight={treeRowHeight}
        containerRef={this.listRef}
        insertionGap={editor?.insertionGap}
        renderItem={row => this.renderVirtualRow(row, editor)}
      />
    )
  }

  renderEditorOverlay = (editor: TreeEditor | null) => {
    return <TreeListEditorOverlay editor={editor} />
  }

  handleExport = () => {
    document.querySelector<globalThis.HTMLElement>('.download-bookmark-icon')?.click()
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
    const { rows } = this.getVisibleTreeData()
    const editor = this.getEditorOverlayState(rows)
    return (
      <div className={`tree-list item-type-${type}`}>
        <div className='tree-list-header'>
          {
            staticList
              ? null
              : this.renderNewButtons()
          }
          {
            this.renderSearch()
          }
        </div>
        <div
          className='item-list-wrap'
          style={listStyle}
          ref={this.listRef}
          tabIndex={0}
          onKeyDown={this.handleListKeyDown}
          onDragEnd={this.handleDragEnd}
        >
          {this.renderVirtualTreeContent(rows, editor)}
          {this.renderEditorOverlay(editor)}
        </div>
      </div>
    )
  }
}
