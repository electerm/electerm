import React, { Component } from 'react'
import ShortcutEdit from '../shortcuts/shortcut-editor'
import { isShortcutTaken } from '../shortcuts/shortcut-utils'
import { fromAccelerator, toAccelerator } from '../shortcuts/native-hotkey'
import './setting.styl'

export default class HotkeySetting extends Component {
  onChangeHotkey = (name, shortcut, layout) => {
    // Convert shortcut from ShortcutEdit format to Electron accelerator format
    const electronShortcut = toAccelerator(shortcut, { layout })
    return this.props.onSaveConfig({
      [name]: electronShortcut
    })
  }

  handleClear = () => {
    return this.props.onSaveConfig({
      hotkey: ''
    })
  }

  render () {
    const { hotkey } = this.props
    const shortcutProps = {
      data: {
        name: 'hotkey',
        shortcut: fromAccelerator(hotkey),
        index: 0
      },
      updateConfig: this.onChangeHotkey,
      isTaken: combo => isShortcutTaken(combo, { bindingName: 'hotkey' }),
      handleClear: this.handleClear,
      renderClear: true
    }

    return <ShortcutEdit {...shortcutProps} />
  }
}
