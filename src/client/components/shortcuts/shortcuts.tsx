import { PureComponent } from 'react'
import type { StoreConfig } from '../../types/platform'
import type { ShortcutDefinition } from './shortcuts-defaults'
import { readNativeKeyLayout, type KeyLayout } from './native-hotkey.ts'
import ShortcutEdit from './shortcut-editor'
import message from '../common/message'
import { Button, Empty, Select } from 'antd'
import { SettingsHeader, SettingsSection } from '../setting-panel/settings-layout'
import {
  isShortcutTaken, getShortcutValue, shortcutDefinitions, shortcutPlatform
} from './shortcut-utils.ts'

const e = window.translate

interface Binding {
  name: string
  label: string
  shortcut: string
  options?: ShortcutDefinition['options']
  clearable: boolean
}

export default class Shortcuts extends PureComponent<Pick<StoreConfig, 'shortcuts'>, { query: string }> {
  state = { query: '' }

  handleResetAll = async () => {
    const layout = await readNativeKeyLayout()
    const { shortcuts } = window.store.config
    const conflict = shortcutDefinitions.some(definition => {
      const bindingName = definition.name + '_' + shortcutPlatform
      const value = definition[shortcutPlatform]
      return getShortcutValue(definition, shortcuts) !== value &&
        isShortcutTaken(value, layout, { bindingName, shortcuts: {} })
    })
    if (conflict) return message.info(e('shortcutAlreadyExists'))
    window.store.updateConfig({
      shortcuts: {}
    })
    return undefined
  }

  updateConfig = (name: string, value: string) => {
    window.store.updateConfig({
      shortcuts: { ...window.store.config.shortcuts, [name]: value }
    })
  }

  renderBinding (binding: Binding) {
    const isTaken = (combo: string, layout: KeyLayout) => isShortcutTaken(combo, layout, { bindingName: binding.name })
    if (binding.options) {
      return (
        <Select<string>
          aria-label={binding.label}
          value={binding.shortcut}
          options={binding.options.map(({ value, label }) => ({ value, label: value ? label : e('notSet') }))}
          onChange={async value => {
            if (isTaken(value, await readNativeKeyLayout())) return message.info(e('shortcutAlreadyExists'))
            this.updateConfig(binding.name, value)
            return undefined
          }}
        />
      )
    }
    return (
      <ShortcutEdit
        buttonType='text'
        data={binding}
        isTaken={isTaken}
        updateConfig={this.updateConfig}
        renderClear={binding.clearable}
        handleClear={() => this.updateConfig(binding.name, '')}
      />
    )
  }

  render () {
    const { query } = this.state
    const { shortcuts } = this.props
    const title = e('settingShortcuts')
    const terms = query.trim().toLowerCase().split(/\s+/)
    const groups = new Map<string, Binding[]>()
    for (const definition of shortcutDefinitions) {
      if (definition.readonly) continue
      const [scope, action] = definition.name.split('_')
      const group = e(scope === 'terminal' ? 'terminal' : 'common')
      const label = e(definition.label || action) + (definition.labelSuffix || '')
      const name = definition.name + '_' + shortcutPlatform
      const shortcut = getShortcutValue(definition, shortcuts)
      const searchable = [group, label, definition.name, shortcut].join(' ').toLowerCase()
      if (!terms.every(term => searchable.includes(term))) continue
      const bindings = groups.get(group) || []
      bindings.push({ name, label, shortcut, options: definition.options, clearable: !definition[shortcutPlatform] })
      groups.set(group, bindings)
    }
    return (
      <div className='preferences'>
        <SettingsHeader
          title={title} query={query} onSearch={query => this.setState({ query })}
          searchLabel={e('search') + ' · ' + title}
        />
        {Array.from(groups, ([group, bindings]) => (
          <SettingsSection key={group} title={group}>
            {bindings.map(binding => (
              <div className='preferences-row' key={binding.name} data-setting={binding.name}>
                <span className='preferences-label'>{binding.label}</span>
                <div className='preferences-control'>
                  {this.renderBinding(binding)}
                </div>
              </div>
            ))}
          </SettingsSection>
        ))}
        {!groups.size && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={e('notFoundContent')} />}
        {!query.trim() && (
          <Button className='preferences-reset' onClick={this.handleResetAll}>
            {e('resetAllToDefault')}
          </Button>
        )}
      </div>
    )
  }
}
