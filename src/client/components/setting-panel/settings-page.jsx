import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, ConfigProvider, Empty, Input, InputNumber, Segmented, Select, Switch } from 'antd'
import { CodeOutlined, SearchOutlined, SlidersOutlined } from '@ant-design/icons'
import { isSettingAvailable } from '../../common/setting-options'
import { terminalSettingWikiLinks } from '../../common/constants'
import { pageSettings, resolveField } from './page-settings'
import { applySettingsPatch, settingValue } from './settings-patch'
import { settingsText } from './settings-messages'
import { useSettingsLocale } from './settings-antd-locale'
import SettingsJson from './settings-json'
import commonGroups from './setting-common'
import terminalGroups from './setting-terminal'
import equal from 'fast-deep-equal'
import defaultSettings from '../../common/default-setting'
import { resetAgentPermissions } from '../ai/agent-permission-preferences'
import message from '../common/message'
import HelpIcon from '../common/help-icon'
import './settings-page.styl'

const e = window.translate

function controlFor (row, definition, value, onChange) {
  const id = 'setting-' + row.key
  const props = { id, value, onChange, 'aria-label': row.label }
  if (row.render) return row.render(props)
  const { type, options, min, max } = resolveField(definition)
  if (type === 'boolean') return <Switch id={id} aria-label={row.label} checked={value} onChange={onChange} />
  if (type === 'number' || type === 'integer') {
    return (
      <InputNumber
        {...props}
        min={min} max={max} step={row.step || 1}
        precision={type === 'integer' ? 0 : undefined}
        onChange={v => {
          if (Number.isFinite(v) && v >= min && (max === undefined || v <= max)) onChange(v)
        }}
      />
    )
  }
  if (options || type === 'array of strings') {
    const mode = type === 'array of strings' ? (options ? 'multiple' : 'tags') : undefined
    return (
      <Select
        {...props}
        mode={mode}
        options={options?.map(o => typeof o === 'string' ? { value: o, label: o } : o)}
        popupMatchSelectWidth={false}
      />
    )
  }
  const Component = row.multiline ? Input.TextArea : Input
  return <Component {...props} rows={row.multiline ? 4 : undefined} placeholder={row.placeholder} onChange={event => onChange(event.target.value)} />
}

export default function SettingsPage (props) {
  const locale = useSettingsLocale(props.config.language || window.initLanguage)
  return (
    <ConfigProvider locale={locale}>
      <SettingsEditor {...props} validationMessages={locale.Form.defaultValidateMessages} />
    </ConfigProvider>
  )
}

function SettingsEditor ({ terminal, config, store, validationMessages }) {
  const title = e(terminal ? 'terminal' : 'common')
  const header = useRef(null)
  function save (patch) {
    return applySettingsPatch(store, patch)?.catch(err => message.error(err.message))
  }
  function reset () {
    if (!terminal) resetAgentPermissions()
    const { hotkey, ...defaults } = defaultSettings
    const changes = Object.entries(defaults).filter(([key, value]) => !equal(config[key], value))
    save(Object.fromEntries(changes))
    if (hotkey !== config.hotkey) save({ hotkey })
  }
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState('form')
  const catalog = useMemo(pageSettings, [config.language, config.theme])
  const fields = {}
  const values = {}
  const terms = query.trim().toLowerCase().split(/\s+/)
  const searching = !!query.trim()
  const params = { config, store, save }
  const groups = (terminal ? terminalGroups : commonGroups)(params)
  if (searching) {
    const other = terminal ? commonGroups : terminalGroups
    groups.push(...other(params).map(group => ({ ...group, otherPage: true })))
  }
  const sections = groups.map(({ title: groupTitle, rows, otherPage }) => {
    const pageTitle = otherPage ? e(terminal ? 'common' : 'terminal') : title
    const heading = searching ? pageTitle + ' · ' + groupTitle : groupTitle
    const matches = []
    for (const item of rows) {
      if (!item) continue
      const row = typeof item === 'string' ? { key: item } : item
      if (!isSettingAvailable(row.key)) continue
      const keys = [row.key, ...(row.extraKeys || [])]
      for (const key of keys) {
        if (!otherPage && Object.hasOwn(catalog, key)) {
          fields[key] = catalog[key]
          values[key] = settingValue(config, key, fields[key])
        }
      }
      if (row.hidden) continue
      const label = row.label || e(row.key)
      const search = [pageTitle, groupTitle, label, ...keys, ...(row.aliases || [])].join(' ').toLowerCase()
      if (terms.every(term => search.includes(term))) matches.push({ ...row, label })
    }
    return { title: heading, rows: matches }
  }).filter(group => group.rows.length)
  const searchLabel = `${e('search')} · ${e('common')} / ${e('terminal')}`
  const resetLabel = e('resetAllToDefault')
  const showReset = !query.trim() || terms.every(term => resetLabel.toLowerCase().includes(term))

  useLayoutEffect(() => {
    const scroller = header.current?.closest('.setting-col-content')
    if (scroller) scroller.scrollTop = 0
  }, [query, mode, title])

  function jumpToSection (section) {
    const scroller = header.current.closest('.setting-col-content')
    const target = document.getElementById('preferences-section-' + section)
    if (target && scroller) scroller.scrollTop += target.getBoundingClientRect().top - header.current.getBoundingClientRect().bottom - 4
  }

  return (
    <div className='preferences'>
      <header ref={header} className='preferences-header'>
        <div className='preferences-heading'>
          <h2>{title}</h2>
          <Segmented
            aria-label={e('settings')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'form', icon: <SlidersOutlined />, label: settingsText('settingsForm') },
              { value: 'json', icon: <CodeOutlined />, label: 'JSON' }
            ]}
          />
        </div>
        {mode === 'form' && (
          <div className='preferences-tools'>
            <Input
              allowClear prefix={<SearchOutlined />} aria-label={searchLabel}
              placeholder={searchLabel} value={query} onChange={event => setQuery(event.target.value)}
            />
            {!searching && (
              <Select
                aria-label={settingsText('settingsJumpToSection')} placeholder={settingsText('settingsJumpToSection')} value={null}
                onChange={jumpToSection} popupMatchSelectWidth={false}
                options={sections.map(({ title }, i) => ({ value: i, label: title }))}
              />
            )}
          </div>
        )}
      </header>
      {mode === 'json'
        ? <SettingsJson fields={fields} values={values} store={store} validationMessages={validationMessages} />
        : (
          <>
            {sections.map((group, i) => (
              <section key={group.title} id={'preferences-section-' + i} className='preferences-section'>
                <h3>{group.title}</h3>
                <div className='preferences-card'>
                  {group.rows.map(row => {
                    const help = row.help || terminalSettingWikiLinks[row.key]
                    return (
                      <div key={row.key} data-setting={row.key} className={'preferences-row' + (row.wide ? ' stacked' : '')}>
                        {!row.selfLabeled && (
                          <div className='preferences-label'>
                            <label htmlFor={'setting-' + row.key}>{row.label}</label>
                            {help && <HelpIcon link={help} />}
                          </div>
                        )}
                        <div className='preferences-control'>
                          {controlFor(row, catalog[row.key], settingValue(config, row.key, catalog[row.key]), v => save({ [row.key]: v }))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
            {!sections.length && !showReset && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
            {showReset && <Button className='preferences-reset' onClick={reset}>{resetLabel}</Button>}
          </>
          )}
    </div>
  )
}
