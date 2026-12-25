/**
 * file list table
 */

import { Component, createRef } from 'react'
import { Dropdown } from 'antd'
import FileSection from './file-item'
import PagedList, { rowHeight } from './paged-list'
import FileListTableHeader from './file-table-header'
import {
  CheckOutlined
} from '@ant-design/icons'
import IconHolder from '../sys-menu/icon-holder'
import { filesRef } from '../common/ref'
import findParent from '../../common/find-parent'
import { removeClass } from '../../common/class'

const e = window.translate
const fileItemCls = 'sftp-item'
const onDragCls = 'sftp-ondrag'
const onDragOverCls = 'sftp-dragover'
const onMultiDragCls = 'sftp-dragover-multi'

// Leave space for the parent directory and two file rows below the controls.
const sftpControlsHeight = 42 + 30 + 32 + 22
export const minSftpHeight = sftpControlsHeight + 3 * rowHeight

export default class FileListTable extends Component {
  constructor (props) {
    super(props)
    this.state = {
      ...this.initFromProps(),
      scrollTop: 0
    }
  }

  containerRef = createRef()

  onDragOver = e => {
    e.preventDefault()
  }

  onDragEnter = e => {
    let { target } = e
    target = findParent(target, '.' + fileItemCls)
    if (!target) {
      return e.preventDefault()
    }
    if (this.dropTarget && this.dropTarget !== target) {
      this.dropTarget.classList.remove(onDragOverCls)
    }
    this.dropTarget = target
    target.classList.add(onDragOverCls)
  }

  onDragLeave = e => {
    let { target } = e
    target = findParent(target, '.' + fileItemCls)
    if (!target) {
      return e.preventDefault()
    }
    if (
      this.containerRef.current &&
      !this.containerRef.current.contains(e.relatedTarget)
    ) {
      target.classList.remove(onDragOverCls)
    }
  }

  onDrop = e => {
    e.preventDefault()
    let { target } = e
    if (!target) {
      return
    }
    target = findParent(target, '.' + fileItemCls)
    if (!target) {
      return
    }
    const id = target.getAttribute('data-id')
    const ref = filesRef.get('file-' + id)
    if (ref) {
      ref.onDrop(e)
    }
  }

  onDragEnd = e => {
    this.props.modifier({
      onDrag: false
    })
    document.querySelectorAll('.' + onDragCls).forEach((d) => {
      removeClass(d, onDragCls, onMultiDragCls)
    })
    document.querySelectorAll('.' + onDragOverCls).forEach((d) => {
      removeClass(d, onDragOverCls)
    })
    e && e.dataTransfer && e.dataTransfer.clearData()
  }

  componentDidMount () {
    this.revealItem()
    this.checkForMore()
  }

  componentDidUpdate (prevProps) {
    const { reveal, fileList, path } = this.props
    const filterChanged = prevProps.keyword !== this.props.keyword
    const reposition = filterChanged || prevProps.height !== this.props.height ||
      prevProps.showFilter !== this.props.showFilter
    if (prevProps.path !== path || (reveal && (prevProps.reveal !== reveal || reposition))) {
      this.revealItem()
    } else if (prevProps.sortProp !== this.props.sortProp || prevProps.sortDirection !== this.props.sortDirection ||
      filterChanged || prevProps.showHidden !== this.props.showHidden ||
      (prevProps.fileList !== this.props.fileList && this.props.fileList[0]?.isEditing)) {
      this.containerRef.current.scrollTop = 0
    } else if (reveal && prevProps.fileList !== fileList) {
      // Appending a page leaves the target in place. Resolving symlinks
      // can move it or remove rows above it, even in server order.
      const previous = prevProps.fileList.findIndex(file => file.id === reveal.id)
      if (previous >= 0 && fileList[previous]?.id !== reveal.id) this.revealItem()
    }
    this.checkForMore()
  }

  visibleEnd () {
    const { scrollTop, clientHeight } = this.containerRef.current
    return scrollTop ? Math.ceil((scrollTop + clientHeight) / rowHeight) : 0
  }

  checkForMore = () => {
    const content = this.containerRef.current
    if (this.props.loadMore && content.clientHeight &&
      content.scrollHeight - content.scrollTop - content.clientHeight < 10 * rowHeight) {
      this.props.loadMore()
    }
  }

  revealItem = () => {
    const { reveal, fileList, parentItem } = this.props
    const content = this.containerRef.current
    const index = reveal ? fileList.findIndex(file => file.id === reveal.id) : -1
    if (index < 0) {
      content.scrollTop = 0
    } else {
      const top = (index + Number(!!parentItem)) * rowHeight
      if (top < content.scrollTop || top + rowHeight > content.scrollTop + content.clientHeight) {
        content.scrollTop = top
      }
      if (this.props.scrollSection) {
        // Virtualized rows may not be mounted yet. Use the row offset after
        // scrolling the list to also reveal it within the outer section.
        const section = content.closest('.sftp-section')
        // In very short cells the caret and the selected row may not fit
        // together. Plain type-to-filter keeps the row in view instead.
        const filter = section.querySelector('.sftp-keyword-bar input:focus')
        if (filter) {
          filter.scrollIntoView({ block: 'nearest' })
          return
        }
        const offset = content.getBoundingClientRect().top - section.getBoundingClientRect().top
        const y = offset + top - content.scrollTop
        if (y < 0) section.scrollTop += y
        else if (y + rowHeight > section.clientHeight) section.scrollTop += y + rowHeight - section.clientHeight
      }
    }
  }

  onScroll = (e) => {
    this.setState({ scrollTop: e.target.scrollTop })
  }

  initFromProps = (pps = this.getPropsDefault()) => {
    const { length } = pps
    const size = (100 / length)
    const max = (100 - length * 2)
    const min = 2
    const properties = pps.map((name, i) => {
      return {
        id: name,
        max,
        min,
        size
      }
    })
    return {
      properties
    }
  }

  getPropsDefault = () => {
    return this.props.config.filePropsEnabled || [
      'name',
      'size',
      'modifyTime'
    ]
  }

  /**
   * In mobile mode, only show the file name to save horizontal space.
   * Returns the effective properties used for rendering both the
   * table header and individual file items.
   */
  getRenderProperties = () => {
    if (window.store.isMobile) {
      return [{
        id: 'name',
        max: 98,
        min: 2,
        size: 100
      }]
    }
    return this.state.properties
  }

  getPropsAll = () => {
    return [
      'name',
      'size',
      'modifyTime',
      'accessTime',
      'owner',
      'group',
      'mode',
      'path',
      'ext'
    ]
  }

  // Only the columns touching the handle exchange space. Both the header
  // and the file rows use the same percentages.
  onResize = (index, size) => {
    this.setState(old => {
      const properties = old.properties.slice()
      const left = properties[index]
      const right = properties[index + 1]
      properties[index] = { ...left, size }
      properties[index + 1] = { ...right, size: left.size + right.size - size }
      return { properties }
    })
  }

  renderTableHeader = () => {
    const headerProps = {
      renderContextMenu: this.renderContextMenu,
      onContextMenu: this.onContextMenu,
      onClickName: this.onClickName,
      onResize: this.onResize,
      properties: this.getRenderProperties(),
      sortDirection: this.props.sortDirection,
      sortProp: this.props.serverOrder ? null : this.props.sortProp
    }
    return (
      <FileListTableHeader {...headerProps} />
    )
  }

  onToggleProp = name => {
    const { properties } = this.state
    const names = properties.map(d => d.id)
    const all = this.getPropsAll()
    const newProps = names.includes(name)
      ? names.filter(d => d !== name)
      : [...names, name]
    const props = all.filter(g => newProps.includes(g))
    const update = this.initFromProps(props)
    window.store.setConfig({
      filePropsEnabled: props
    })
    this.setState(update)
  }

  onClickName = (e) => {
    const id = e.currentTarget.getAttribute('data-id')
    const { properties } = this.state
    const propObj = properties.find(
      p => p.id === id
    )
    if (!propObj) {
      return
    }
    const { id: name } = propObj
    const { sortDirection, sortProp } = this.props
    const sortDirectionNew = sortProp === name && sortDirection === 'desc' ? 'asc' : 'desc'
    const { type } = this.props
    window.store.setSftpSortSetting({
      [type]: {
        direction: sortDirectionNew,
        prop: name
      }
    })

    this.props.modifier({
      [`sortDirection.${type}`]: sortDirectionNew,
      [`sortProp.${type}`]: name
    })
  }

  renderContextMenu = () => {
    const { properties } = this.state
    const all = this.getPropsAll()
    const selectedNames = properties.map(d => d.id)
    return all.map((p, i) => {
      const selected = selectedNames.includes(p)
      const disabled = !i
      const icon = disabled || selected ? <CheckOutlined /> : <IconHolder />
      return {
        key: p,
        label: e(p),
        disabled,
        icon
      }
    })
  }

  setClickFileId = (id) => {
    this.currentFileId = id
  }

  renderItem = (item, index) => {
    const { type } = this.props
    const cls = item.isParent ? 'parent-file-item' : 'real-file-item'
    const key = item.id ?? index + 'file-item'
    const fileProps = {
      ...this.props.getFileProps(item, type),
      virtualIndex: index,
      cls,
      properties: this.getRenderProperties(),
      setClickFileId: this.setClickFileId
    }
    return (
      <FileSection
        {...fileProps}
        key={key}
      />
    )
  }

  onContextMenu = ({ key }) => {
    this.onToggleProp(key)
  }

  handleClick = (e) => {
    const target = e.target.closest('[data-id]')
    if (target) {
      const id = target.getAttribute('data-id')
      const refKey = 'file-' + id
      const ref = filesRef.get(refKey)
      if (ref) {
        ref.onClick(e)
      }
    }
  }

  handleDoubleClick = (e) => {
    const target = e.target.closest('[data-id]')
    if (target) {
      const id = target.getAttribute('data-id')
      const ref = filesRef.get('file-' + id)
      if (ref) {
        ref.transferOrEnterDirectory(e)
      }
    }
  }

  getClickedFile = () => {
    const refKey = this.currentFileId
    return filesRef.get(refKey)
  }

  handleDropdownOpenChange = (open) => {
    if (open) {
      this.forceUpdate()
    }
  }

  onContextMenuFile = ({ key }) => {
    if (key !== 'more-submenu') {
      const inst = this.getClickedFile()
      if (inst) {
        inst[key]()
      }
    }
  }

  renderContextMenuFile = () => {
    const fileInst = this.getClickedFile()
    return fileInst ? fileInst.renderContextMenu() : []
  }

  renderParent = (type) => {
    const { parentItem } = this.props
    return parentItem
      ? this.renderItem(parentItem)
      : null
  }

  render () {
    const { fileList, height, type } = this.props
    const reserved = sftpControlsHeight + (this.props.showFilter ? rowHeight : 0)
    const containerHeight = Math.max(0, (this.props.scrollSection ? minSftpHeight : height) - reserved)
    const props = {
      ref: this.containerRef,
      className: 'sftp-table-content overscroll-y relative',
      style: {
        height: containerHeight
      },
      draggable: false,
      onScroll: this.onScroll,
      onClick: this.handleClick,
      onDoubleClick: this.handleDoubleClick,
      onDragOver: this.onDragOver,
      onDragEnter: this.onDragEnter,
      onDragLeave: this.onDragLeave,
      onDrop: this.onDrop,
      onDragEnd: this.onDragEnd
    }
    const ddProps = {
      menu: {
        items: this.renderContextMenuFile(),
        onClick: this.onContextMenuFile
      },
      trigger: ['contextMenu'],
      onOpenChange: this.handleDropdownOpenChange
    }
    return (
      <div className='sftp-table relative'>
        {this.renderTableHeader()}
        <Dropdown {...ddProps}>
          <div
            {...props}
          >
            {
                this.props.renderEmptyFile(
                  type,
                  {
                    setClickFileId: this.setClickFileId
                  }
                )
            }
            {this.renderParent(type)}
            <PagedList
              list={fileList}
              renderItem={this.renderItem}
              scrollTop={this.state.scrollTop}
              hasParent={!!this.props.parentItem}
              containerHeight={containerHeight}
            />
          </div>
        </Dropdown>
      </div>
    )
  }
}
