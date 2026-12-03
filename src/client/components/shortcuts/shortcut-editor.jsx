import { PureComponent, createRef } from 'react'
import {
  Button,
  Input,
  Space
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

  handleConfirm = async (shortcut = this.state.shortcut) => {
    if (this.confirming || !shortcut) return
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
      if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        // Native layout validation can outlast the keypress. Bind Enter to
        // the current capture rather than clearing it or saving an older one.
        if (this.pendingDraft?.revision === this.draftRevision) {
          this.pendingDraft.confirm = true
          return
        }
        if (this.state.shortcut) return this.handleConfirm()
      }
      this.draftRevision++
      this.setState({ shortcut: '' })
      return this.warnControlKey()
    }
    const shortcut = getKeyCombo(e)
    if (!shortcut) return
    const draft = { revision: ++this.draftRevision, confirm: false }
    this.pendingDraft = draft
    this.setState({ shortcut: '' })
    const layout = await readNativeKeyLayout()
    if (this.pendingDraft === draft) this.pendingDraft = null
    if (draft.revision !== this.draftRevision) return
    if (this.props.isTaken(shortcut, layout)) return this.warnExist()
    this.setState({ shortcut })
    if (draft.confirm) return this.handleConfirm(shortcut)
  }

  renderStatic () {
    const { data, renderClear, handleClear, buttonType } = this.props
    return (
      <Space.Compact>
        <Button
          type={buttonType}
          className='edit-shortcut-button'
          aria-label={[window.translate('edit'), data.label, data.shortcut].filter(Boolean).join(' · ')}
          onClick={this.handleEditClick}
        >
          {data.shortcut && <span>{data.shortcut}</span>}
          <EditFilled className='shortcut-edit-icon' aria-hidden />
        </Button>
        {renderClear && data.shortcut && handleClear && (
          <Button
            type={buttonType}
            aria-label={window.translate('del')} icon={<CloseOutlined />}
            onClick={handleClear}
          />
        )}
      </Space.Compact>
    )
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
          onClick={() => this.handleConfirm()}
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
          readOnly autoFocus
          aria-label={this.props.data.label || window.translate('settingShortcuts')}
          className='shortcut-input'
        />
      </div>
    )
  }
}
