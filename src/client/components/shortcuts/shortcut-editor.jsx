import { PureComponent, createRef } from 'react'
import {
  Button,
  Input
} from 'antd'
import message from '../common/message'
import {
  EditFilled,
  CheckOutlined,
  CloseOutlined
} from '@ant-design/icons'
import { throttle } from 'lodash-es'
import { getKeyCombo } from './terminal-key-combo.js'

export default class ShortcutEdit extends PureComponent {
  state = {
    editMode: false,
    shortcut: ''
  }

  containerRef = createRef()

  componentWillUnmount () {
    this.removeEventListener()
    this.warnControlKey.cancel()
    this.warnExist.cancel()
  }

  addEventListener = () => {
    document.addEventListener('click', this.handleClickOuter, true)
    // Capture the combination before the document's application shortcuts run.
    window.addEventListener('keydown', this.handleKeyDown, true)
    window.addEventListener('wheel', this.handleKeyDown, { capture: true, passive: false })
  }

  removeEventListener = () => {
    document.removeEventListener('click', this.handleClickOuter, true)
    window.removeEventListener('keydown', this.handleKeyDown, true)
    window.removeEventListener('wheel', this.handleKeyDown, true)
  }

  handleClickOuter = (e) => {
    const container = this.containerRef.current
    if (container && !container.contains(e.target)) {
      this.handleCancel()
    }
  }

  handleEditClick = () => {
    this.setState({
      editMode: true,
      shortcut: ''
    }, this.addEventListener)
  }

  handleCancel = () => {
    this.setState({
      editMode: false
    }, this.removeEventListener)
  }

  handleConfirm = () => {
    const {
      name
    } = this.props.data
    if (this.props.isTaken(this.state.shortcut)) {
      this.setState({ shortcut: '' })
      return this.warnExist()
    }
    this.props.updateConfig(
      name, this.state.shortcut
    )
    this.handleCancel()
  }

  warnControlKey = throttle(() => {
    message.info(
      window.translate('required') + ' · Ctrl / Shift / Alt / Meta',
      undefined
    )
  }, 3000)

  warnExist = throttle(() => {
    message.info(
      window.translate('shortcutAlreadyExists'),
      undefined
    )
  }, 3000)

  handleKeyDown = (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.isComposing || e.repeat) return
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      if (e.code === 'Escape') return this.handleCancel()
      this.setState({ shortcut: '' })
      return this.warnControlKey()
    }
    const shortcut = getKeyCombo(e)
    if (!shortcut) return
    if (this.props.isTaken(shortcut)) {
      this.setState({ shortcut: '' })
      return this.warnExist()
    }
    this.setState({ shortcut })
  }

  renderStatic () {
    const {
      shortcut
    } = this.props.data
    return (
      <Button
        className='edit-shortcut-button'
      >
        <span>{shortcut}</span>
        <EditFilled
          className='shortcut-edit-icon pointer mg1l'
          aria-label={window.translate('edit')}
          onClick={this.handleEditClick}
        />
        {
          this.renderClear()
        }
      </Button>
    )
  }

  renderClear () {
    const { renderClear, handleClear, data } = this.props
    const hasShortcut = data && data.shortcut
    if (renderClear && hasShortcut && handleClear) {
      return (
        <CloseOutlined
          className='pointer mg1l'
          aria-label={window.translate('del')}
          onClick={handleClear}
        />
      )
    }
  }

  renderAfter () {
    const {
      shortcut
    } = this.state
    if (!shortcut) {
      return null
    }
    return (
      <>
        <CheckOutlined
          aria-label={window.translate('ok')}
          onClick={this.handleConfirm}
          className='pointer'
        />
        <CloseOutlined
          aria-label={window.translate('cancel')}
          onClick={this.handleCancel}
          className='pointer mg1l'
        />
      </>
    )
  }

  render () {
    const {
      shortcut,
      editMode
    } = this.state
    if (!editMode) {
      return this.renderStatic()
    }
    return (
      <div ref={this.containerRef}>
        <Input
          suffix={this.renderAfter()}
          value={shortcut}
          readOnly
          className='shortcut-input'
        />
      </div>
    )
  }
}
