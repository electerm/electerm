import type { ReactNode } from 'react'
import type { ClientStore, StoreConfig } from './platform'
import type { pageSettings } from '../components/setting-panel/page-settings'
import type { CUSTOM_EDITOR_AUTO_OPEN_LS_KEY, CUSTOM_EDITOR_COMMAND_LS_KEY } from '../components/text-editor/custom-editor'

type Catalog = ReturnType<typeof pageSettings>
export type SettingKey = keyof Catalog
export type SettingsFields = Partial<Catalog>
export type SettingsValues = Pick<StoreConfig, SettingKey>

export interface SettingsPageProps {
  config: Partial<StoreConfig>
  store: ClientStore
  terminal: boolean
}

export interface GroupOptions extends Omit<SettingsPageProps, 'terminal'> {
  save: (patch: Partial<StoreConfig>) => void
}

// These rows manage their own state and never appear in the JSON editor.
type LocalControl = typeof CUSTOM_EDITOR_AUTO_OPEN_LS_KEY | typeof CUSTOM_EDITOR_COMMAND_LS_KEY |
  'loginPassword' | 'registerDeepLink' | 'addToContextMenu' | 'installCommand'
export type RowValues = Required<SettingsValues> & Record<LocalControl, undefined>
export type RowKey = keyof RowValues
export type RowFields = Catalog & Partial<Record<LocalControl, never>>

export interface ControlProps<Value> {
  id: string
  'aria-label': string
  value: Value
  onChange: (value: Value) => void
}

export type SettingRow<K extends RowKey = RowKey> = {
  label?: string
  help?: string
  placeholder?: string
  aliases?: string[]
  extraKeys?: SettingKey[]
  wide?: boolean
  multiline?: boolean
  hidden?: boolean
  selfLabeled?: boolean
  step?: number
} & (
  | { key: K & SettingKey, render?: never }
  | { [P in K]: { key: P, render: (props: ControlProps<RowValues[P]>) => ReactNode } }[K]
)

export interface SettingsGroup {
  title: string
  rows: (SettingKey | SettingRow | false)[]
  otherPage?: boolean
}
