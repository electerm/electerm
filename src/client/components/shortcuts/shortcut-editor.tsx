import { PureComponent, createRef } from 'react'
import {
  Button,
  type ButtonProps,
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
import { readNativeKeyLayout, type KeyLayout } from './native-hotkey.ts'
import { getKeyCombo } from './terminal-key-combo.ts'

interface EditorProps<Name extends string> {
  data: { name: Name, shortcut?: string, label?: string }
  buttonType?: ButtonProps['type']
  isTaken: (shortcut: string, layout: KeyLayout) => boolean
  updateConfig: (name: Name, shortcut: string, layout: KeyLayout) => void
  renderClear?: boolean
  handleClear?: () => void
  onConfirming?: (confirming: boolean) => void
}

interface EditorState {
  editMode: boolean
  shortcut: string
}

export default class ShortcutEdit<Name extends string = string> extends PureComponent<EditorProps<Name>, EditorState> {
  state = {
    editMode: false,
    shortcut: ''
  }

  containerRef = createRef<globalThis.HTMLDivElement>()
  confirming = false
  pendingDraft: { revision: number, confirm: boolean } | null = null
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

  handleClickOuter = (e: globalThis.MouseEvent) => {
    const container = this.containerRef.current
    if (!this.confirming && container && e.target instanceof globalThis.Node && !container.contains(e.target)) {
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

  handleKeyDown = async (e: globalThis.KeyboardEvent | globalThis.WheelEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const keyboard = 'deltaY' in e ? undefined : e
    if (keyboard?.isComposing || keyboard?.repeat) return
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      if (keyboard?.code === 'Escape') return this.handleCancel()
      if (keyboard?.key === 'Enter' || keyboard?.code === 'Enter' || keyboard?.code === 'NumpadEnter') {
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
