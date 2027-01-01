import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { Button, ConfigProvider, Empty, Input, InputNumber, Segmented, Select, Switch } from 'antd'
import { CodeOutlined, SlidersOutlined } from '@ant-design/icons'
import { isSettingAvailable } from '../../common/setting-options'
import { terminalSettingWikiLinks } from '../../common/constants'
import { pageSettings, resolveField, type defaultValidationMessages, type SettingField } from './page-settings'
import { applySettingsPatch, hasSetting, settingValue } from './settings-patch'
import { useSettingsLocale } from './settings-antd-locale'
import SettingsJson from './settings-json'
import commonGroups from './setting-common'
import terminalGroups from './setting-terminal'
import equal from 'fast-deep-equal'
import defaultSettings from '../../common/default-setting'
import { resetAgentPermissions } from '../ai/agent-permission-preferences'
import message from '../common/message'
import { SettingsHeader, SettingsLabel, SettingsSection } from './settings-layout'
import type { StoreConfig } from '../../types/platform'
import type {
  RowFields, RowKey, RowValues, SettingKey, SettingRow, SettingsFields, SettingsPageProps, SettingsValues
} from '../../types/settings-page'

const e = window.translate
const wikiLinks: Partial<Record<RowKey, string>> = terminalSettingWikiLinks
type LabeledRow<K extends RowKey = RowKey> = SettingRow<K> & { label: string }
type EditorProps = SettingsPageProps & { validationMessages: typeof defaultValidationMessages }

function controlFor<K extends RowKey> (
  row: LabeledRow<K>,
  definition: SettingField | undefined,
  value: RowValues[K],
  onChange: (value: unknown) => void
) {
  const id = 'setting-' + row.key
  const props = { id, 'aria-label': row.label }
  if (row.render) return row.render({ ...props, value, onChange })
  if (!definition) return null
  const { type, options, min, max } = resolveField(definition)
  if (type === 'boolean') return <Switch {...props} checked={value as boolean} onChange={onChange} />
  if (type === 'number' || type === 'integer') {
    return (
      <InputNumber<number>
        {...props} value={value as number}
        min={min} max={max} step={row.step || 1}
        precision={type === 'integer' ? 0 : undefined}
        onChange={v => {
          if (v !== null && Number.isFinite(v) && min !== undefined && v >= min && (max === undefined || v <= max)) onChange(v)
        }}
      />
    )
  }
  if (options || type === 'array of strings') {
    const mode = type === 'array of strings' ? (options ? 'multiple' : 'tags') : undefined
    return (
      <Select
        {...props} value={value as string | string[]} onChange={onChange}
        mode={mode}
        options={options?.map(o => typeof o === 'string' ? { value: o, label: o } : o)}
        popupMatchSelectWidth={false}
      />
    )
  }
  const Component = row.multiline ? Input.TextArea : Input
  return (
    <Component
      {...props} value={value as string} rows={row.multiline ? 4 : undefined}
      placeholder={row.placeholder} onChange={event => onChange(event.target.value)}
    />
  )
}

export default function SettingsPage (props: SettingsPageProps) {
  const locale = useSettingsLocale(props.config.language || window.initLanguage)
  return (
    <ConfigProvider locale={locale}>
      <SettingsEditor {...props} validationMessages={locale.Form.defaultValidateMessages} />
    </ConfigProvider>
  )
}

function SettingsEditor ({ terminal, config, store, validationMessages }: EditorProps) {
  const title = e(terminal ? 'terminal' : 'common')
  const header = useRef<globalThis.HTMLElement>(null)
  function save (patch: Partial<StoreConfig>) {
    return applySettingsPatch(store, patch)?.catch((err: unknown) => message.error(err instanceof Error ? err.message : String(err)))
  }
  function reset () {
    if (!terminal) resetAgentPermissions()
    // Reset also supersedes pending edits to keys still at their defaults.
    store.cancelPendingConfigChanges(defaultSettings)
    const { hotkey, ...defaults } = defaultSettings
    const changes = Object.entries(defaults).filter(([key, value]) => !equal(config[key as keyof typeof defaults], value))
    save(Object.fromEntries(changes))
    if (hotkey !== config.hotkey) save({ hotkey })
  }
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState('form')
  // Show the top sections first. Build the rest at lower priority, but
  // always make every section available to search, jump and JSON editing.
  const [allSections, setAllSections] = useState(false)
  useEffect(() => {
    startTransition(() => setAllSections(true))
  }, [])
  const catalog: RowFields = useMemo(pageSettings, [config.language, config.theme])
  const fields: SettingsFields = {}
  const values: SettingsValues = {}
  function includeField<K extends SettingKey> (key: K) {
    fields[key] = catalog[key]
    values[key] = settingValue(config, key, catalog[key])
  }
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
    const matches: LabeledRow[] = []
    for (const item of rows) {
      if (!item) continue
      const row: SettingRow = typeof item === 'string' ? { key: item } : item
      if (!isSettingAvailable(row.key)) continue
      const keys = [row.key, ...(row.extraKeys || [])]
      for (const key of keys) {
        if (!otherPage && hasSetting(catalog, key)) includeField(key)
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
  const visibleSections = allSections || searching ? sections : sections.slice(0, 2)

  function jumpToSection (section: number | null) {
    if (!header.current || section === null) return
    const scroller = header.current.closest('.setting-col-content')
    const target = document.getElementById('preferences-section-' + section)
    if (target && scroller) scroller.scrollTop += target.getBoundingClientRect().top - header.current.getBoundingClientRect().bottom - 4
  }

  return (
    <div className='preferences'>
      <SettingsHeader
        headerRef={header} title={title}
        query={mode === 'form' ? query : undefined} onSearch={mode === 'form' ? setQuery : undefined}
        searchLabel={searchLabel}
        action={
          <Segmented
            aria-label={e('settings')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'form', icon: <SlidersOutlined />, label: e('settingsForm') },
              { value: 'json', icon: <CodeOutlined />, label: 'JSON' }
            ]}
          />
        }
      >
        {!searching && (
          <Select
            aria-label={e('settingsJumpToSection')} placeholder={e('settingsJumpToSection')} value={null}
            onChange={jumpToSection} popupMatchSelectWidth={false}
            onOpenChange={allSections ? undefined : () => setAllSections(true)}
            options={sections.map(({ title }, i) => ({ value: i, label: title }))}
          />
        )}
      </SettingsHeader>
      {mode === 'json'
        ? <SettingsJson fields={fields} values={values} store={store} validationMessages={validationMessages} />
        : (
          <>
            {visibleSections.map((group, i) => (
              <SettingsSection key={group.title} id={'preferences-section-' + i} title={group.title}>
                {group.rows.map(row => {
                  const help = row.help || wikiLinks[row.key]
                  return (
                    <div key={row.key} data-setting={row.key} className={'preferences-row' + (row.wide ? ' stacked' : '')}>
                      {!row.selfLabeled && (
                        <SettingsLabel htmlFor={'setting-' + row.key} label={row.label} help={help} />
                      )}
                      <div className='preferences-control'>
                        {controlFor(row, catalog[row.key], settingValue(config, row.key, catalog[row.key]), v => save({ [row.key]: v }))}
                      </div>
                    </div>
                  )
                })}
              </SettingsSection>
            ))}
            {!sections.length && !showReset && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
            {showReset && visibleSections.length === sections.length && <Button className='preferences-reset' onClick={reset}>{resetLabel}</Button>}
          </>
          )}
    </div>
  )
}
