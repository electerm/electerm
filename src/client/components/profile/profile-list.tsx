/**
 * Saved connection profiles
 */

import type { Profile } from '../../models/profile'
import ListItemActions from '../common/list-item-actions'
import List from '../setting-panel/list'
import { PlusOutlined } from '@ant-design/icons'
import classnames from 'classnames'
import highlight from '../common/highlight'
import ProfileTransport from './profile-transport'

export default class ProfileList extends List<'profiles'> {
  onClickItem = (item: Profile) => {
    this.props.onClickItem(item)
  }

  renderItem = (item: Profile, i: number) => {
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
      name,
      this.state.keyword
    )
    return (
      <div
        key={id}
        className={cls}
        onClick={() => this.onClickItem(item)}
        data-id={id}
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
          {this.renderDelBtn(item)}
        </ListItemActions>
      </div>
    )
  }

  renderTransport = () => {
    return (
      <ProfileTransport />
    )
  }

  filter = (list: readonly Profile[]) => {
    const { keyword } = this.state
    return keyword
      ? list.filter((item) => {
        const n = (item.name || '').toLowerCase()
        const k = keyword.toLowerCase()
        return n.includes(k)
      })
      : list
  }
}
