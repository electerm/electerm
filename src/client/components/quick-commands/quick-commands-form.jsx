import { PureComponent } from 'react'
import QuickCommandForm from './quick-commands-form-elem'
import { Form } from 'antd'
import ShortcutEdit from '../shortcuts/shortcut-editor'
import { readNativeKeyLayout } from '../shortcuts/native-hotkey'
import { isShortcutTaken } from '../shortcuts/shortcut-utils'
import generate from '../../common/uid'
import message from '../common/message'
import { LoadingOutlined } from '@ant-design/icons'

const e = window.translate

function ShortcutField ({ commandId, value, onChange, onConfirming }) {
  return (
    <ShortcutEdit
      data={{ name: 'shortcut', shortcut: value }}
      isTaken={(combo, layout) => isShortcutTaken(combo, layout, { commandId })}
      onConfirming={onConfirming}
      updateConfig={(_, shortcut) => onChange(shortcut)}
      handleClear={() => onChange('')}
      renderClear
    />
  )
}

export default class QuickCommandFormIndex extends PureComponent {
  state = {
    ready: false
  }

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

  handleConfirming = confirmingShortcut => this.setState({ confirmingShortcut })

  handleSave = async update => {
    const { store, formData, onSaved } = this.props
    if (update.shortcut) {
      const layout = await readNativeKeyLayout()
      if (isShortcutTaken(update.shortcut, layout, { commandId: formData.id })) {
        return message.info(e('shortcutAlreadyExists'))
      }
    }
    if (formData.id) {
      if (formData.command) {
        update.command = ''
      }
      store.editQuickCommand(formData.id, update)
    } else {
      const command = { ...update, id: generate() }
      if (formData.isRecorded) {
        command.isRecorded = true
      }
      store.addQuickCommand(command)
      if (!onSaved) {
        store.setSettingItem({ id: '', name: e('newQuickCommand') })
      }
    }
    message.success(e('saved'))
    onSaved?.()
  }

  render () {
    const { ready } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const { formData, store } = this.props
    return (
      <QuickCommandForm
        formData={formData}
        quickCommandTags={store.quickCommandTags}
        onSave={this.handleSave}
        onMissingAIConfig={this.props.onMissingAIConfig}
        saveContainer={this.props.saveContainer}
        disableSubmit={this.state.confirmingShortcut}
      >
        <Form.Item label={e('settingShortcuts')} name='shortcut'>
          <ShortcutField commandId={formData.id} onConfirming={this.handleConfirming} />
        </Form.Item>
      </QuickCommandForm>
    )
  }
}
