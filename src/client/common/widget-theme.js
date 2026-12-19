import { defaultTheme } from './theme-defaults.js'
import { resolveTheme } from './resolve-theme.js'

const fields = defaultTheme()
const hex = /^#(?:[\da-f]{3}|[\da-f]{6})$/i
const rgba = /^rgba\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*(?:0|0?\.\d+|1)\)$/

function validColor (group, key, value) {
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
function colors (group, source) {
  const result = {}
  for (const key of Object.keys(fields[group])) {
    const value = source?.[key]
    if (validColor(group, key, value)) result[key] = value
  }
  return result
}

// One chain per window. Register ports in instance order, before loading the
// workers: their scripts can finish loading in a different order.
export function createWidgetThemeHost (commit, timeout = 500) {
  const clients = new Map()
  let base
  let generation = 0
  let serial = 0
  let pending

  function ask (port, hook, detail) {
    return new Promise(resolve => {
      const request = ++serial
      const finish = patch => {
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
    setTheme (theme) {
      base = theme
      apply()
    },
    attach (port, settings = {}) {
      const hooks = new Set()
      clients.set(port, { hooks, settings })
      return {
        receive (data) {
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
