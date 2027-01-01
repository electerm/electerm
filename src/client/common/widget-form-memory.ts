/**
 * Read and write what a widget form remembers between visits.
 *
 * The rules — which fields are remembered, and why a write merges — live in
 * ./widget-form-memory-utils.ts; this file is only the local-storage half of it,
 * keyed `widget-config-<id>` and stored through safe-local-storage like the rest
 * of the app's per-widget state.
 */
import { safeGetItemJSON, safeSetItemJSON } from './safe-local-storage'
import {
  widgetConfigKey,
  pickRemembered,
  mergeRemembered,
  type WidgetFields,
  type WidgetValues
} from './widget-form-memory-utils'

function readStored (id: string) {
  const stored = safeGetItemJSON(widgetConfigKey(id), {})
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
}

// The remembered subset only; the caller lays it over the manifest defaults.
export function rememberedValues (id: string, configs: WidgetFields) {
  return pickRemembered(configs, readStored(id))
}

export function rememberValues (id: string, configs: WidgetFields, values: WidgetValues) {
  const next = mergeRemembered(configs, values, readStored(id))
  if (next) {
    safeSetItemJSON(widgetConfigKey(id), next)
  }
}
