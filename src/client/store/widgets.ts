/**
 * widgets related functions
 */

import { matchesWidgetAIConfig, type WidgetAIConfig } from '../common/ai-feature'
import { getOrCreateApiKey } from '../common/widget-api-key'
import message from '../components/common/message'
import {
  settingMap,
  settingPanelMobileBreakpoint
} from '../common/constants'
import getInitItem from '../common/init-setting-item'
import deepCopy from 'json-deep-copy'
import { noteWidgets } from '../common/credential-provider.tsx'
import { safeGetItemJSON, safeSetItemJSON } from '../common/safe-local-storage'
import { currentLang, localizeWidgetInfo } from '../common/widget-i18n'
import type { ClientStore } from '../types/platform'
import type { AutoRunWidget, InstalledWidget, WidgetConfig, WidgetInstance } from '../types/widgets'

const builtinNameKeys = new Map([
  ['batch-op', 'batchOperation'],
  ['local-file-server', 'staticFileServer'],
  ['local-ftp-server', 'localFtpServer'],
  ['mcp-server', 'mcpServer'],
  ['rename', 'fileRenamer'],
  ['ssh-server', 'sshServer']
])

function builtinName (widgetId: string, fallback: string) {
  const key = builtinNameKeys.get(widgetId)
  return key && window.getLang()?.[key] ? window.translate(key) : fallback
}

function isRecord (value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// A widget with its own UI has no generated form: it keeps its config through
// window.electerm.updateConfig, which lands in localStorage. Autorun should
// start with the latest values (e.g. a provider switched in the widget panel),
// not with the config snapshot taken when it was first started.
function savedWidgetConfig (widgetId: string): WidgetConfig {
  const stored = safeGetItemJSON(`widget-config-${widgetId}`, {})
  return isRecord(stored) ? stored : {}
}

function autoRunConfig (item: AutoRunWidget) {
  const config: WidgetConfig = deepCopy(item.config || {})
  return { ...config, ...savedWidgetConfig(item.widgetId) }
}

export default {
  async listWidgets (): Promise<InstalledWidget[]> {
    const widgets = await window.pre.runGlobalAsync('listWidgets')
    // The manifest is English; a widget may ship its own translations in
    // electerm.i18n. The language lives here, in the renderer, so apply it
    // before any panel or list sees the info object.
    const lang = currentLang()
    const localized = widgets.map(widget => {
      if (widget.builtin) {
        const name = builtinName(widget.id, widget.info.name)
        return { ...widget, info: { ...widget.info, name } }
      }
      return { ...widget, info: localizeWidgetInfo(widget.info, lang) }
    })
    // a password manager widget among them (bookmark form, connect)
    noteWidgets(localized)
    return localized
  },

  async runWidget (widgetId: string, config?: WidgetConfig) {
    // If this is MCP server widget, initialize MCP handler first
    if (widgetId === 'mcp-server') {
      window.store.initMcpHandler()
    }
    const result = await window.pre.runGlobalAsync('runWidget', widgetId, config)
    if (isRecord(result) && result.instanceId) {
      // the instance is the main process's, so re-read the list instead of
      // assembling one here (see refreshWidgetInstances)
      await window.store.refreshWidgetInstances()
    }
    return result
  },

  /**
   * Mirror the main process's running instances into the store.
   *
   * An instance only exists in the main process, so the renderer must not build
   * its own list from run results: a page reload (or a second window) would
   * then show nothing as running while the instances are still alive — and the
   * sidebar badge, the Run/Stop button and the instance detail panel all read
   * this array. Every start and stop path ends here.
   *
   * `autoRun` is the one field the renderer owns (store.autoRunWidgets), so it
   * is merged in rather than asked for.
   */
  async refreshWidgetInstances () {
    const { store } = window
    let list
    try {
      list = await window.pre.runGlobalAsync('listWidgetInstances')
    } catch (err) {
      console.error('Failed to list widget instances:', err)
      return
    }
    const autoRun = new Map<string, AutoRunWidget>()
    for (const item of store.autoRunWidgets || []) {
      autoRun.set(item.widgetId, item)
    }
    store.widgetInstances = (list || []).map(item => {
      const auto = autoRun.get(item.widgetId)
      return {
        id: item.instanceId,
        title: `${builtinName(item.widgetId, item.name)} (${item.instanceId})`,
        widgetId: item.widgetId,
        serverInfo: item.serverInfo,
        // an AI config the widget offered to apply, whitelisted in the main
        // process (app/widgets/ai-config.js)
        aiConfig: item.aiConfig,
        config: item.config,
        startedAt: item.startedAt,
        autoRun: !!auto,
        autoRunId: auto ? auto.id : undefined
      }
    })
  },

  // Drop one renderer-side entry. Only for reconciling a row whose instance the
  // main process no longer has (crash, re-import): everything else reads the
  // list back from the main process instead (refreshWidgetInstances).
  dropWidgetInstance (instanceId: WidgetInstance['id']) {
    const {
      widgetInstances
    } = window.store
    // assigned, not spliced: an in-place mutation fires no subscriber, and the
    // instance list, the sidebar badge and the detail panel all read this array
    window.store.widgetInstances = widgetInstances.filter(w => w.id !== instanceId)
  },

  /**
   * Delete a running instance — the × on its row, labelled "delete", so it has
   * to stay deleted.
   *
   * Stopping alone is not enough: the widget is also in the launch list
   * (store.autoRunWidgets), and a reload starts everything in it, which put the
   * row straight back — that is why the green "autoRun" tag is the tell. So
   * stop it *and* take it out of the launch list.
   */
  async deleteWidgetInstance (instanceId: WidgetInstance['id']) {
    const { store } = window
    const instance = store.widgetInstances.find(w => w.id === instanceId)
    if (!instance) {
      return
    }
    const stopped = await store.stopWidget(instanceId)
    if (!stopped) {
      // still running: leave the launch entry alone rather than half-delete
      return
    }
    store.setWidgetAutoRun(instance.widgetId, false)
    if (store.settingItem && store.settingItem.id === instanceId) {
      store.closeWidgetInstance()
    }
  },

  // Selecting a running instance in the widgets list shows its detail + log in
  // the right column, the same way selecting a widget shows its run form.
  selectWidgetInstance (instance: WidgetInstance) {
    const { store } = window
    store.setSettingItem(instance)
    // narrow panels drill into the right col content after picking an instance
    if (window.store.innerWidth <= settingPanelMobileBreakpoint) {
      window.store.settingMobileView = 'content'
    }
  },

  // back to the widget form — used when the instance being viewed is gone
  closeWidgetInstance () {
    const { store } = window
    store.setSettingItem(getInitItem([], settingMap.widgets))
  },

  async stopWidget (instanceId: WidgetInstance['id']) {
    const {
      store
    } = window
    try {
      // the main process answers undefined for an instance it has already
      // lost, which is a stop that succeeded as far as the renderer cares: the
      // refresh below then drops the stale row
      await window.pre.runGlobalAsync('stopWidget', instanceId)
    } catch (err) {
      console.error('stopWidget error', err)
      message.error('Failed to stop widget: ' + (isRecord(err) ? err.message : String(err)))
      return false
    }
    await store.refreshWidgetInstances()
    return true
  },

  async runWidgetFunc (instanceId: WidgetInstance['id'], funcName: string, ...args: unknown[]) {
    return window.pre.runGlobalAsync('runWidgetFunc', instanceId, funcName, ...args)
  },

  // Apply the AI config a widget proposed with its result (see
  // app/widgets/ai-config.js, which whitelists the fields in the main process).
  // A widget offering a new endpoint must never inherit another provider's
  // API key or authenticated proxy. Reuse an identical offer when possible.
  applyWidgetAIConfig (aiConfig: WidgetAIConfig | null | undefined) {
    if (!aiConfig?.baseURLAI) return
    const { store } = window
    const existing = store.aiConfigs.find(conf => matchesWidgetAIConfig(conf, aiConfig))
    const { roleAI, languageAI } = store.activeAIConfig || store.newAIConfig()
    const record = existing || store.saveAIConfig({
      ...store.newAIConfig(),
      roleAI,
      languageAI,
      nameAI: aiConfig.baseURLAI,
      ...aiConfig
    })
    store.applyAIConfig(record.id)
    message.success(window.translate('saved'))
  },

  openWidgetsModal () {
    const {
      store
    } = window
    store.setSettingItem(getInitItem([], settingMap.widgets))
    store.settingTab = settingMap.widgets
    store.openSettingModal()
  },

  // Autorun has two UIs: the sidebar thunderbolt and a UI widget's own switch.
  // One idempotent setter keeps the launch list, the sidebar badge and the
  // widget's stored choice on the same value, whichever one the user used.
  setWidgetAutoRun (widgetId: string, enabled: boolean, config?: WidgetConfig) {
    const { store } = window
    if (!store.autoRunWidgets) {
      store.autoRunWidgets = []
    }
    let item = store.autoRunWidgets.find(w => w.widgetId === widgetId)
    if (!enabled) {
      // Older windows could save duplicate rows under different random IDs.
      if (item) store.forgetWidgetAutoRun(widgetId)
      item = undefined
    } else if (!item) {
      // Profile commits merge by row ID. Two windows enabling the same
      // widget must agree on its ID even before either receives the edit.
      item = { id: `widget:${widgetId}`, widgetId, config: deepCopy(config || {}) }
      store.autoRunWidgets.push(item)
    } else if (config && (widgetId === 'ssh-server' || widgetId === 'local-ftp-server')) {
      // A successful Run replaces the old launch password. Form memory
      // deliberately omits it, so the previous snapshot would keep winning.
      item.config = deepCopy(config)
    }
    for (const instance of store.widgetInstances) {
      if (instance.widgetId !== widgetId) continue
      instance.autoRun = !!item
      instance.autoRunId = item?.id
    }
    safeSetItemJSON(`widget-config-${widgetId}`, { ...savedWidgetConfig(widgetId), autoRun: !!enabled })
  },

  // Uninstall: the launch list is the renderer's, so the entry has to go here
  // as well — otherwise every launch tries to start a folder that is gone.
  forgetWidgetAutoRun (widgetId: string) {
    const { store } = window
    if (!store.autoRunWidgets) {
      return
    }
    store.autoRunWidgets = store.autoRunWidgets.filter(w => w.widgetId !== widgetId)
  },

  toggleAutoRunWidget (instance: WidgetInstance) {
    window.store.setWidgetAutoRun(instance.widgetId, !instance.autoRun, instance.config)
  },

  async startInstalledAssetWidget (widget: InstalledWidget) {
    const { id, info } = widget
    if (!info.hasClientAssets || !info.autoRun) {
      return
    }
    const config = savedWidgetConfig(id)
    if (config.autoRun === false) {
      return
    }
    const { store } = window
    const instance = store.widgetInstances.find(instance => instance.widgetId === id)
    const defaults = Object.fromEntries(info.configs.map(field => [field.name, field.default] as const))
    const runConfig = { ...defaults, ...config }
    if (!instance) {
      await store.runWidget(id, runConfig)
    }
    store.setWidgetAutoRun(id, true, instance ? instance.config : runConfig)
  },

  async startAutoRunWidgets (mcpLaunch?: boolean) {
    const { store } = window
    // Restored windows can start together. Read the live instances inside
    // the lock so a slow startup cannot leave another window a stale list.
    const start = async () => {
      await store.refreshWidgetInstances()
      await autoRunWidgets(store, mcpLaunch)
    }
    if (window.et.isWebApp) return start()
    return navigator.locks.request('electerm-widget-autorun', start)
  }
}

async function autoRunWidgets (store: ClientStore, mcpLaunch?: boolean) {
  const items = store.autoRunWidgets || []
  const running = new Set(store.widgetInstances.map(i => i.widgetId))
  if (running.has('mcp-server')) store.initMcpHandler()
  if (mcpLaunch) {
    try {
      const hasMcpAutoRun = items.some(item =>
        item.widgetId === 'mcp-server' && autoRunConfig(item).autoRun !== false
      )
      const launch = await window.pre.runGlobalAsync('prepareMcpLaunch', hasMcpAutoRun)
      if (launch?.notice) {
        message.warning(launch.notice, 10)
      } else if (launch && !running.has('mcp-server')) {
        store.initMcpHandler()
        const key = launch.needsKey ? getOrCreateApiKey('mcp-server', 'apiKey') : undefined
        await window.pre.runGlobalAsync('startPendingMcp', key)
        await store.refreshWidgetInstances()
      }
    } catch (err) {
      store.onError(err)
    }
  }
  for (const item of items) {
    if (running.has(item.widgetId)) {
      continue
    }
    try {
      const runConfig = autoRunConfig(item)
      // The widget's own switch can turn autorun off without the list being
      // rewritten (older saved entries, or a config restored from backup).
      if (runConfig.autoRun === false) {
        continue
      }
      if (item.widgetId === 'mcp-server') {
        // An older launch entry may hold the only copy of the key.
        runConfig.apiKey = getOrCreateApiKey(item.widgetId, 'apiKey', runConfig.apiKey)
      }
      // runWidget refreshes the instance list from the main process
      await store.runWidget(item.widgetId, runConfig)
      running.add(item.widgetId)
    } catch (err) {
      console.error(`Failed to autorun widget ${item.widgetId}:`, err)
    }
  }
}
