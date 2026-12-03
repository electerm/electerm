import { PureComponent } from 'react'
import { readNativeKeyLayout } from './native-hotkey.js'
import ShortcutEdit from './shortcut-editor'
import message from '../common/message'
import deepCopy from 'json-deep-copy'
import {
  Table,
  Button
} from 'antd'
import {
  isShortcutTaken, getShortcutValue, shortcutDefinitions, shortcutPlatform
} from './shortcut-utils.js'

const e = window.translate

export default class Shortcuts extends PureComponent {
  handleResetAll = async () => {
    const layout = await readNativeKeyLayout()
    const { shortcuts } = window.store.config
    const conflict = shortcutDefinitions.some(definition => {
      const bindingName = definition.name + '_' + shortcutPlatform
      const value = definition[shortcutPlatform]
      return getShortcutValue(definition, shortcuts) !== value &&
        isShortcutTaken(value, { bindingName, shortcuts: {}, layout })
    })
    if (conflict) return message.info(e('shortcutAlreadyExists'))
    window.store.updateConfig({
      shortcuts: {}
    })
  }

  updateConfig = (name, value) => {
    const shortcuts = deepCopy(window.store.config.shortcuts || {})
    shortcuts[name] = value
    window.store.updateConfig({
      shortcuts
    })
  }

  getData () {
    const { shortcuts = {} } = this.props.config
    return shortcutDefinitions
      .filter(g => !g.readonly)
      .map((c, i) => {
        const name = c.name + '_' + shortcutPlatform
        const [scope, action] = c.name.split('_')
        const label = e(c.label || action)
        return {
          index: i + 1,
          name,
          description: scope === 'terminal' ? `[${e('terminal')}] ${label}` : label,
          // shortcuts that are unbound by default can be cleared again
          clearable: !c[shortcutPlatform],
          shortcut: getShortcutValue(c, shortcuts)
        }
      })
  }

  render () {
    const columns = [
      {
        title: 'NO.',
        dataIndex: 'index',
        key: 'index',
        render: (index) => {
          return index
        }
      },
      {
        title: e('description'),
        dataIndex: 'description',
        key: 'description'
      },
      {
        title: e('settingShortcuts'),
        dataIndex: 'shortcut',
        key: 'shortcut',
        render: (shortcut, inst) => {
          return (
            <ShortcutEdit
              data={inst}
              isTaken={(combo, layout) => isShortcutTaken(combo, { bindingName: inst.name, layout })}
              updateConfig={this.updateConfig}
              renderClear={inst.clearable}
              handleClear={() => this.updateConfig(inst.name, '')}
            />
          )
        }
      }
    ]
    const props = {
      dataSource: this.getData(),
      columns,
      bordered: true,
      pagination: false,
      size: 'small',
      rowKey: 'name'
    }
    return (
      <>
        <Table
          {...props}
        />
        <div className='pd1y'>
          <Button
            onClick={this.handleResetAll}
          >
            {e('resetAllToDefault')}
          </Button>
        </div>
      </>
    )
  }
}
