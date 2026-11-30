import { Button, Checkbox, Radio } from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import { backspaceModes } from '../../common/setting-options'
import { shiftEnterSequence } from '../../common/terminal-key-sequences'
import Link from '../common/external-link'
import { terminalSettingWikiLinks } from '../../common/constants'
import defaultSettings from '../../common/default-setting'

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

export default function SessionMenuSettings ({ config, overrides, wrapDisabled, toggleWrap, onChange }) {
  function changeSetting (name, value, globalValue) {
    onChange(name, value === globalValue ? undefined : value)
  }

  function resetButton (name, label) {
    if (overrides[name] === undefined) return null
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

  function settingRow (name, label, control = label) {
    const language = config.language || window.initLanguage || 'en_us'
    const section = language.startsWith('zh') ? '中文' : 'english'
    const help = `${e('help')} (${label})`
    return (
      <div className='session-setting-row'>
        {control}
        <span className='session-setting-actions'>
          {resetButton(name, label)}
          <Link to={`${terminalSettingWikiLinks[name]}#${section}`} aria-label={help} title={help} />
        </span>
      </div>
    )
  }

  function renderToggle (name) {
    const globalValue = !!config[name]
    return settingRow(name, e(name), (
      <Checkbox
        checked={overrides[name] ?? globalValue}
        onChange={({ target }) => changeSetting(name, target.checked, globalValue)}
      >
        {e(name)}
      </Checkbox>
    ))
  }

  function renderSequence (name, label, options, globalValue) {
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
      {settingRow('disableWrap', e('disableWrap'), (
        <Checkbox checked={wrapDisabled} onChange={toggleWrap}>{e('disableWrap')}</Checkbox>
      ))}
      {renderToggle('showCmdSuggestions')}
      {renderToggle('mouseEventsRequireAlt')}
      {renderSequence('backspaceMode', e('terminalBackSpaceMode'), backspaceOptions, backspace)}
      {renderSequence('shiftEnterMode', 'Shift+Enter', options, shiftEnter)}
    </div>
  )
}
