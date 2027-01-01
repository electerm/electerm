/**
 * Trigger list for the settings panel (left col), follows quick commands list.
 */
import ListItemActions from '../common/list-item-actions'
import List from '../setting-panel/list'
import { PlusOutlined, CopyOutlined } from '@ant-design/icons'
import classnames from 'classnames'
import highlight from '../common/highlight'
import deepCopy from 'json-deep-copy'
import uid from '../../common/uid'
import TriggerTransport from './trigger-transport.tsx'
import type { MouseEvent } from 'react'
import type { Identified } from '../../common/bookmark-types'
import type { Trigger } from '../../store/init-state'

const e = window.translate

export default class TriggerSettingList extends List<'triggers'> {
  del = (item: Identified, e?: MouseEvent) => {
    e?.stopPropagation()
    this.props.store.delTrigger(item)
  }

  onClickItem = (item: Trigger) => {
    this.props.onClickItem(item)
  }

  duplicateItem = (e: MouseEvent, item: Trigger) => {
    e.stopPropagation()
    const copy = deepCopy(item)
    copy.id = uid()
    copy.name = (item.name || 'Unnamed') + ' (copy)'
    window.store.addTrigger(copy)
  }

  renderDuplicateBtn = (item: Trigger) => {
    if (!item.id) {
      return null
    }
    return (
      <CopyOutlined
        title={e('duplicate')}
        onClick={(e) => this.duplicateItem(e, item)}
      />
    )
  }

  renderItem = (item: Trigger) => {
    if (!item) {
      return null
    }
    const { activeItemId } = this.props
    const { name, id } = item
    const cls = classnames(
      'item-list-unit',
      {
        active: activeItemId === id
      }
    )
    const title = highlight(
      name || 'Unnamed',
      this.state.keyword
    )
    return (
      <div
        key={id}
        className={cls}
        onClick={() => this.onClickItem(item)}
      >
        <div className='elli pd1y pd2x list-item-title' title={name}>
          {
            !id
              ? <PlusOutlined className='mg1r' />
              : null
          }
          {title}
        </div>
        <ListItemActions>
          {this.renderDuplicateBtn(item)}
          {this.renderDelBtn(item)}
        </ListItemActions>
      </div>
    )
  }

  renderTransport = () => {
    return (
      <TriggerTransport
        store={this.props.store}
      />
    )
  }
}
