import { PureComponent } from 'react'
import shortcutsDefaultsGen from './shortcuts-defaults'
import ShortcutEdit from './shortcut-editor'
import deepCopy from 'json-deep-copy'
import {
  Table,
  Button
} from 'antd'
import { isMacJs as isMac } from '../../common/constants.js'
import {
  getKeysTakenData
} from './shortcut-utils.js'

const e = window.translate

const shortcutsDefaults = shortcutsDefaultsGen()

// language-neutral labels for the arrow-key aliases: the direction is the
// description, so no new locale keys are needed
const arrowLabels = {
  arrowUp: '↑',
  arrowDown: '↓',
  arrowLeft: '←',
  arrowRight: '→'
}

export default class Shortcuts extends PureComponent {
  handleResetAll = () => {
    window.store.updateConfig({
      shortcuts: {}
    })
  }

  updateConfig = (name, value) => {
    const { config } = this.props
    const shortcuts = deepCopy(config.shortcuts || {})
    shortcuts[name] = value
    window.store.updateConfig({
      shortcuts
    })
  }

  getData () {
    const { shortcuts = {} } = this.props.config
    return shortcutsDefaults
      .filter(g => !g.readonly)
      .map((c, i) => {
        const propName = isMac ? 'shortcutMac' : 'shortcut'
        const name = c.name + '_' + propName
        const configured = shortcuts[name]
        return {
          index: i + 1,
          name,
          readonly: c.readonly,
          // shortcuts that are unbound by default can be cleared again, and a
          // default can opt in with `clearable: true`
          clearable: !c.readonly && (c.clearable || !c[propName]),
          shortcut: c.readonly
            ? c[propName]
            : (configured === undefined ? c[propName] : configured)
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
        dataIndex: 'name',
        key: 'name',
        render: (name) => {
          const [a, b] = name.split('_')
          const pre = a === 'terminal' ? `[${e('terminal')}] ` : ''
          return pre + (arrowLabels[b] || e(b))
        }
      },
      {
        title: e('settingShortcuts'),
        dataIndex: 'shortcut',
        key: 'shortcut',
        render: (shortcut, inst) => {
          const { readonly } = inst
          if (readonly) {
            return (
              <span className='readonly'>
                {
                  shortcut.split(',').map(s => {
                    return (
                      <span className='shortcut-unit' key={s}>{s}</span>
                    )
                  })
                }
              </span>
            )
          }
          return (
            <ShortcutEdit
              data={inst}
              keysTaken={getKeysTakenData()}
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
      rowKey: 'id'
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
