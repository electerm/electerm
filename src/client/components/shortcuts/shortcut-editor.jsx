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
import { readNativeKeyLayout } from './native-hotkey.js'
import { getKeyCombo } from './terminal-key-combo.js'

export default class ShortcutEdit extends PureComponent {
  state = {
    editMode: false,
    shortcut: ''
  }

  containerRef = createRef()
  draftRevision = 0

  componentWillUnmount () {
    this.draftRevision++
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
    if (!this.confirming && container && !container.contains(e.target)) {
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
    this.draftRevision++
    this.setState({
      editMode: false
    }, this.removeEventListener)
  }

  handleConfirm = async () => {
    if (this.confirming) return
    const { shortcut } = this.state
    const revision = ++this.draftRevision
    this.confirming = true
    this.props.onConfirming?.(true)
    try {
      const layout = await readNativeKeyLayout()
      if (revision !== this.draftRevision) return
      if (this.props.isTaken(shortcut, layout)) {
        this.setState({ shortcut: '' })
        return this.warnExist()
      }
      this.props.updateConfig(this.props.data.name, shortcut, layout)
      this.handleCancel()
    } finally {
      this.confirming = false
      this.props.onConfirming?.(false)
    }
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

  handleKeyDown = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.isComposing || e.repeat) return
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      if (e.code === 'Escape') return this.handleCancel()
      this.draftRevision++
      this.setState({ shortcut: '' })
      return this.warnControlKey()
    }
    const shortcut = getKeyCombo(e)
    if (!shortcut) return
    const revision = ++this.draftRevision
    this.setState({ shortcut: '' })
    const layout = await readNativeKeyLayout()
    if (revision !== this.draftRevision) return
    if (this.props.isTaken(shortcut, layout)) return this.warnExist()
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
