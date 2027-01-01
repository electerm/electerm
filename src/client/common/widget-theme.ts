import { defaultTheme } from './theme-defaults.ts'
import { resolveTheme } from './resolve-theme.ts'
import type { DataId } from './bookmark-types'

export type WidgetSettings = Record<string, string | number | boolean>
type Theme = ReturnType<typeof resolveTheme>
type BaseTheme = Parameters<typeof resolveTheme>[0] & { id?: DataId }
type ThemePatch = Partial<Record<keyof Theme, Record<string, unknown>>>
type ThemeDetail = Theme & { id?: DataId, settings: WidgetSettings }
type Finish = (patch?: ThemePatch) => void

interface ThemePort {
  postMessage(message: { method: 'applyTheme', hook: number, request: number, detail: ThemeDetail }): void
}

// Messages forwarded by the widget asset frame to the renderer.
export type WidgetMessage =
  | { method: 'closeTab' | 'closePanel', id: string, hook?: never }
  | { method: 'themeResult', request: number, patch?: ThemePatch }
  | { method: 'subscribeTheme' | 'unsubscribeTheme', hook: number }

const fields = defaultTheme()
const hex = /^#(?:[\da-f]{3}|[\da-f]{6})$/i
const rgba = /^rgba\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*(?:0|0?\.\d+|1)\)$/

function validColor (group: keyof Theme, key: string, value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 64) return false
  if (hex.test(value)) return true
  // The theme editor supports rgba for terminal colors. Keep the visible
  // background opaque for WebGL, selection blending and OSC 11.
  if (group !== 'themeConfig' || key === 'background') return false
  const match = rgba.exec(value)
  return !!match && match.slice(1).every(n => Number(n) <= 255)
}

// Only the colour keys of a theme cross the worker boundary. In particular,
// never spread worker-supplied keys or arbitrary CSS into the app stylesheet.
function colors (group: keyof Theme, source?: Record<string, unknown>) {
  const result: Record<string, string> = {}
  for (const key of Object.keys(fields[group])) {
    const value = source?.[key]
    if (validColor(group, key, value)) result[key] = value
  }
  return result
}

// One chain per window. Register ports in instance order, before loading the
// workers: their scripts can finish loading in a different order.
export function createWidgetThemeHost (commit: (theme: Theme | null) => void, timeout = 500) {
  const clients = new Map<ThemePort, { hooks: Set<number>, settings: WidgetSettings }>()
  let base: BaseTheme | undefined
  let generation = 0
  let serial = 0
  let pending: { port: ThemePort, request: number, finish: Finish } | null

  function ask (port: ThemePort, hook: number, detail: ThemeDetail) {
    return new Promise<ThemePatch | undefined>(resolve => {
      const request = ++serial
      const finish: Finish = patch => {
        clearTimeout(timer)
        pending = null
        resolve(patch)
      }
      const timer = setTimeout(finish, timeout)
      pending = { port, request, finish }
      port.postMessage({ method: 'applyTheme', hook, request, detail })
    })
  }

  async function apply () {
    const current = ++generation
    pending?.finish()
    if (!base) return
    const overrides = { themeConfig: {}, uiThemeConfig: {} }
    let theme = resolveTheme(base)
    for (const [port, { hooks, settings }] of clients) {
      for (const hook of hooks) {
        const patch = await ask(port, hook, {
          id: base.id,
          themeConfig: colors('themeConfig', theme.themeConfig),
          uiThemeConfig: colors('uiThemeConfig', theme.uiThemeConfig),
          settings
        })
        if (current !== generation) return
        Object.assign(overrides.themeConfig, colors('themeConfig', patch?.themeConfig))
        Object.assign(overrides.uiThemeConfig, colors('uiThemeConfig', patch?.uiThemeConfig))
        theme = resolveTheme(base, overrides)
      }
    }
    const changed = Object.keys(overrides.themeConfig).length || Object.keys(overrides.uiThemeConfig).length
    commit(changed ? theme : null)
  }

  return {
    setTheme (theme: BaseTheme) {
      base = theme
      apply()
    },
    attach (port: ThemePort, settings: WidgetSettings = {}) {
      const hooks = new Set<number>()
      clients.set(port, { hooks, settings })
      return {
        receive (data: WidgetMessage) {
          if (!clients.has(port)) return
          if (data?.method === 'themeResult') {
            if (pending?.port === port && pending.request === data.request) pending.finish(data.patch)
          } else if (Number.isSafeInteger(data?.hook)) {
            if (data.method === 'subscribeTheme' && !hooks.has(data.hook)) {
              hooks.add(data.hook)
              apply()
            } else if (data.method === 'unsubscribeTheme' && hooks.delete(data.hook)) {
              apply()
            }
          }
        },
        dispose () {
          if (clients.delete(port) && hooks.size) apply()
        }
      }
    }
  }
}

export const widgetThemeHost = createWidgetThemeHost(theme => {
  window.store.widgetTheme = theme
})
