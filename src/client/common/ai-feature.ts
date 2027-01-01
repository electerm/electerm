import { requestNotificationPermission } from './desktop-notification.ts'
import type { DataId } from './bookmark-types'

// Widget offers are sanitized by the main process before reaching the UI.
export interface WidgetAIConfig {
  baseURLAI: string
  nameAI?: string
  modelAI?: string
  apiPathAI?: string
  authHeaderNameAI?: string
  apiKeyAI?: string
  proxyAI?: string
}

type AIConfig = Partial<WidgetAIConfig> & { id?: DataId }

export function requestAgentNotificationPermission (mode: string | null | undefined) {
  if (mode === 'agent' && window.store.config.agentCompletionNotification !== false) {
    requestNotificationPermission(window.Notification, { once: true })
  }
}

/**
 * Whether the AI feature is disabled globally.
 *
 * Set `window.et.disableAIFeature = true` (the same way `disableUpgradeCheck`
 * is injected into the built index.html `_global` data) to hide every
 * AI-related button / icon / setting menu in the UI.
 */
export const isAIDisabled = () => {
  return !!(window.et && window.et.disableAIFeature)
}

export function getAIConfigsLabel () {
  return `AI ${window.translate('settings')}`
}

export function getAIConfigName (config: AIConfig) {
  return config.nameAI || config.modelAI || config.baseURLAI || String(config.id || '')
}

export function matchesWidgetAIConfig (config: AIConfig, offer: WidgetAIConfig) {
  return (Object.keys(offer) as (keyof WidgetAIConfig)[]).every(key => (config[key] || '') === offer[key]) &&
    (config.apiKeyAI || '') === (offer.apiKeyAI || '') &&
    (config.proxyAI || '') === (offer.proxyAI || '')
}
