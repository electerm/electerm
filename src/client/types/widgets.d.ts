import type { OpenDialogOptions } from './platform'
import type { WidgetAIConfig } from '../common/ai-feature'
import type { DataId } from '../common/bookmark-types'
import type { ProviderWidget } from '../common/credential-provider-utils'
import type { WidgetValues } from '../common/widget-form-memory-utils'
import type { localizeWidgetInfo } from '../common/widget-i18n'

export type WidgetConfig = WidgetValues

type Manifest = Parameters<typeof localizeWidgetInfo>[0]
export type ConfigField = NonNullable<Manifest['configs']>[number] & {
  default?: unknown
  required?: boolean
  filters?: OpenDialogOptions['filters']
}

// Built-ins can supply bare strings. The host normalizes user manifests
// to labeled objects before the renderer localizes them.
type BuiltinField = Omit<ConfigField, 'choices'> & {
  choices?: readonly (string | NonNullable<ConfigField['choices']>[number])[]
}

type WidgetInfo<Field> = Omit<Manifest, 'configs'> & {
  name: string
  type: 'once' | 'instance' | 'frontend'
  configs: Field[]
  version?: string
  singleInstance?: boolean
  action?: string
  persist?: boolean
  ui?: string
  hasClientAssets?: boolean
  autoRun?: boolean
}

export type InstalledWidget = ProviderWidget & {
  state: 'ok' | 'error'
  error?: string
  warning?: string
} & (
  | { builtin: true, info: WidgetInfo<BuiltinField> }
  | { builtin: false, info: WidgetInfo<ConfigField> }
)

export interface HostWidgetInstance {
  instanceId: DataId
  widgetId: string
  name: string
  startedAt: number
  config: WidgetConfig
  serverInfo: { url?: string, path?: string } | null
  aiConfig: WidgetAIConfig | null
}

// The renderer adds a localized title and the matching saved launch entry.
export type WidgetInstance = Omit<HostWidgetInstance, 'instanceId' | 'name'> & {
  id: DataId
  title: string
  autoRun: boolean
  autoRunId?: DataId
}

export type AutoRunWidget = {
  id: DataId
  widgetId: string
  config?: WidgetConfig
}
