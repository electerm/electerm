import type { Side } from '../../models/transfer'
import type { AddressBookmark } from '../../store/init-state'
import { Component, type MouseEvent, type DragEvent } from 'react'
import {
  CloseCircleOutlined
} from '@ant-design/icons'
import {
  Tag
} from 'antd'
import { isDropAfterHalf, setDropIndicator, clearDropIndicator } from '../../common/drop-position'

interface Props {
  type: Side
  item: AddressBookmark
  handleClick(type: Side, addr: string): void
  handleDel(item: AddressBookmark): void
}

type Drag = DragEvent<globalThis.HTMLDivElement>

export default class AddrBookmarkItem extends Component<Props> {
  handleClick = () => {
    const {
      handleClick,
      item,
      type
    } = this.props
    handleClick(
      type, item.addr
    )
  }

  handleDel = (e: MouseEvent) => {
    e.stopPropagation()
    const {
      handleDel,
      item
    } = this.props
    handleDel(
      item
    )
  }

  handleDragOver = (e: Drag) => {
    e.preventDefault()
    // only the hovered item should show an indicator
    document.querySelectorAll(
      '.addr-bookmark-item.dnd-before, .addr-bookmark-item.dnd-after'
    ).forEach(el => clearDropIndicator(el))
    setDropIndicator(e.currentTarget, isDropAfterHalf(e, e.currentTarget))
  }

  handleDragLeave = (e: Drag) => {
    clearDropIndicator(e.currentTarget)
  }

  handleDragStart = (e: Drag) => {
    e.dataTransfer.setData('idDragged', e.currentTarget.dataset.id || '')
  }

  handleDrop = (e: Drag) => {
    e.preventDefault()
    clearDropIndicator(e.currentTarget)
    const { store } = window
    const [host, idDragged] = e.dataTransfer.getData('idDragged').split('#')
    const idDrop = String(this.props.item.id)
    const dataName = host
      ? 'addressBookmarks'
      : 'addressBookmarksLocal'
    const insertAfter = isDropAfterHalf(e, e.currentTarget)
    store.adjustOrder(dataName, idDragged, idDrop, insertAfter)
  }

  render () {
    const {
      item
    } = this.props
    const id = `${item.host}#${item.id}`
    const globTag = item.isGlobal
      ? <Tag color='green' variant='solid'>G</Tag>
      : null
    return (
      <div
        key={item.id}
        className='sftp-history-item addr-bookmark-item'
        onClick={this.handleClick}
        data-id={id}
        draggable
        data-touch-drag='address'
        onDragOver={this.handleDragOver}
        onDragLeave={this.handleDragLeave}
        onDragStart={this.handleDragStart}
        onDrop={this.handleDrop}
      >
        {globTag}
        <b className='mg1l'>{item.addr}</b>
        <CloseCircleOutlined
          className='del-addr-bookmark'
          data-touch-ignore
          onClick={this.handleDel}
        />
      </div>
    )
  }
}
