import type { ReactNode } from 'react'
import { Button, Checkbox, Radio } from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import { backspaceModes } from '../../common/setting-options'
import { shiftEnterSequence } from '../../common/terminal-key-sequences'
import HelpIcon from '../common/help-icon'
import { terminalSettingWikiLinks } from '../../common/constants'
import defaultSettings from '../../common/default-setting'
import type { StoreConfig } from '../../types/platform'
import type { TerminalSnapshot } from '../../types/tab-move'

type Preferences = TerminalSnapshot['preferences']
type Overrides = Preferences['terminalOverrides']
type SequenceOption = { value: string, label?: string }
type SequenceSetting = 'backspaceMode' | 'shiftEnterMode'
type ToggleSetting = Exclude<keyof Overrides, SequenceSetting>
type Setting = keyof Overrides | 'disableWrap'

export interface SessionMenuSettingsProps {
  split: Preferences['split'] | null
  hasRemote: boolean
  updateSplit(change: Partial<Preferences['split']>): void
  config: Partial<StoreConfig>
  overrides: Overrides
  wrapDisabled: boolean
  toggleWrap(): void
  onChange<K extends keyof Overrides>(name: K, value: Overrides[K]): void
}

const e = window.translate
const backspaceOptions = backspaceModes.map(value => ({
  value,
  label: value === '^H' ? 'BS (0x08 / ^H)' : 'DEL (0x7F / ^?)'
}))
const shiftEnterOptions = [
  { value: '\n', label: 'LF' },
  { value: '\r', label: 'CR' },
  { value: '\r\n', label: 'CRLF' }
]

export default function SessionMenuSettings ({
  split, hasRemote, updateSplit, config, overrides, wrapDisabled, toggleWrap, onChange
}: SessionMenuSettingsProps) {
  function changeSetting<K extends keyof Overrides> (name: K, value: Overrides[K], globalValue: Overrides[K]) {
    onChange(name, value === globalValue ? undefined : value)
  }

  function resetButton (name: Setting, label: string) {
    if (name === 'disableWrap' || overrides[name] === undefined) return null
    const title = `${e('reset')} (${label})`
    return (
      <Button
        type='text'
        size='small'
        icon={<UndoOutlined />}
        aria-label={title}
        title={title}
        onClick={() => onChange(name, undefined)}
      />
    )
  }

  function settingRow (name: Setting, label: string, control: ReactNode = label) {
    return (
      <div className='session-setting-row'>
        <div>
          {control}
          <HelpIcon link={terminalSettingWikiLinks[name]} />
        </div>
        {resetButton(name, label)}
      </div>
    )
  }

  function renderToggle (name: ToggleSetting, label = e(name)) {
    const globalValue = !!config[name]
    return settingRow(name, label, (
      <Checkbox
        checked={overrides[name] ?? globalValue}
        onChange={({ target }) => changeSetting(name, target.checked, globalValue)}
      >
        {label}
      </Checkbox>
    ))
  }

  function renderSequence (name: SequenceSetting, label: string, options: SequenceOption[], globalValue: string) {
    return (
      <div>
        {settingRow(name, label)}
        <Radio.Group
          aria-label={label}
          orientation={name === 'backspaceMode' ? 'vertical' : 'horizontal'}
          value={overrides[name] ?? globalValue}
          onChange={({ target }) => changeSetting(name, target.value, globalValue)}
        >
          {options.map(({ value, label }) => (
            <Radio key={value} value={value}>
              {label || e('default')}{label && value === globalValue && ` (${e('default')})`}
            </Radio>
          ))}
        </Radio.Group>
      </div>
    )
  }

  const backspace = config.backspaceMode || defaultSettings.backspaceMode
  const shiftEnter = shiftEnterSequence(config.shiftEnterMode)
  const options = shiftEnterOptions.some(option => option.value === shiftEnter)
    ? shiftEnterOptions
    : [...shiftEnterOptions, { value: shiftEnter }]
  return (
    <div className='session-menu-settings'>
      {split && (
        <div className='session-split-options'>
          <div>{e('terminal')} · {e('layout')}</div>
          <Radio.Group
            size='small'
            aria-label={e('sshSftpSplitView')}
            value={split.position}
            onChange={event => updateSplit({ position: event.target.value })}
          >
            <Radio.Button value='auto'>{e('auto')}</Radio.Button>
            {Object.entries({ left: '←', right: '→', top: '↑', bottom: '↓' }).map(([position, arrow]) => (
              <Radio.Button
                key={position}
                value={position}
                title={e('terminal') + ' ' + arrow}
                aria-label={e('terminal') + ' ' + arrow}
              >
                <span className={'split-preview ' + position} aria-hidden='true' />
              </Radio.Button>
            ))}
          </Radio.Group>
          {hasRemote && (
            <Checkbox
              checked={split.hideLocal}
              onChange={event => updateSplit({ hideLocal: event.target.checked })}
            >
              {e('hide')} {e('local')} {e('files')}
            </Checkbox>
          )}
        </div>
      )}
      {settingRow('disableWrap', e('disableWrap'), (
        <Checkbox checked={wrapDisabled} onChange={toggleWrap}>{e('disableWrap')}</Checkbox>
      ))}
      {renderToggle('disableKeywordHighlight', `${e('turnOff')} ${e('keywordsHighlight')}`)}
      {renderToggle('showCmdSuggestions')}
      {renderToggle('mouseEventsRequireAlt')}
      {renderSequence('backspaceMode', e('terminalBackSpaceMode'), backspaceOptions, backspace)}
      {renderSequence('shiftEnterMode', 'Shift+Enter', options, shiftEnter)}
    </div>
  )
}
