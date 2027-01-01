import type { WidgetAIConfig } from '../common/ai-feature'
import type { DataId } from '../common/bookmark-types'
import type { ProviderWidget } from '../common/credential-provider-utils'
import type { WidgetValues } from '../common/widget-form-memory-utils'
import type { localizeWidgetInfo } from '../common/widget-i18n'

export type WidgetConfig = WidgetValues

type Manifest = Parameters<typeof localizeWidgetInfo>[0]
type ConfigField = NonNullable<Manifest['configs']>[number] & { default?: unknown }

export type InstalledWidget = ProviderWidget & {
  builtin: boolean
  state: 'ok' | 'error'
  error?: string
  warning?: string
  info: Omit<Manifest, 'configs'> & {
    name: string
    type: 'once' | 'instance' | 'frontend'
    configs: ConfigField[]
    hasClientAssets?: boolean
    autoRun?: boolean
  }
}

export interface HostWidgetInstance {
  instanceId: string
  widgetId: string
  name: string
  startedAt: number
  config: WidgetConfig
  serverInfo: { url?: string, path?: string } | null
  aiConfig: WidgetAIConfig | null
}

// The renderer adds a localized title and the matching saved launch entry.
export type WidgetInstance = Omit<HostWidgetInstance, 'instanceId' | 'name'> & {
  id: string
  title: string
  autoRun: boolean
  autoRunId?: DataId
}

export type AutoRunWidget = {
  id: DataId
  widgetId: string
  config?: WidgetConfig
}
