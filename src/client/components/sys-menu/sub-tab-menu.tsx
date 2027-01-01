import { PureComponent } from 'react'
import type { StoreTab } from '../../store/init-state'
import createTitle from '../../common/create-title'

export default class TabsSubMenuChild extends PureComponent<{ item: StoreTab, onClose: () => void }> {
  handleClick = () => {
    window.store.changeActiveTabId(this.props.item.id)
    // dismiss the system menu popover after switching
    const { onClose } = this.props
    if (onClose) {
      onClose()
    }
  }

  render () {
    const { item } = this.props
    const title = createTitle(item)
    return (
      <button
        type='button'
        className='sub-context-menu-item'
        title={title}
        onClick={this.handleClick}
      >
        {title}
      </button>
    )
  }
}
