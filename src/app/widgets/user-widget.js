/**
 * User widgets: a folder in <data dir>/widgets/<id>/ with a package.json.
 *
 *   package.json      metadata + entries (this is what the host reads to list)
 *   main (js)         main-process entry, same contract as a built-in widget:
 *                     widgetInfo + widgetRun(config, ctx), plus any extra
 *                     exported function the widget's UI calls through
 *                     `electerm.call(name, ...args)`
 *   electerm.ui       optional html file: the widget gets its own panel in the
 *                     renderer, served on electerm-widget://<id>/ inside an
 *                     iframe
 *
 * A widget without `ui` is a config-mode widget: electerm renders the form
 * from `electerm.configs`, calls `electerm.action` (default "run") in the main
 * process on submit, and draws the returned result (message/details/table/
 * buttons/openTab/aiConfig/bookmarks) with its own components. No HTML, no CSS,
 * no bridge. That form remembers the values it was last used with, so a second
 * visit starts where the last one ended; `electerm.persist: false` opts out, and
 * a password field or a generated secret is never stored either way (see
 * client/common/widget-form-memory.js).
 *
 * `electerm.credentialProvider: { get, save }` names two main-process exports
 * that serve passwords for bookmarks that ask for it (`usePasswordManager` in
 * the bookmark form) and have none saved (a password manager widget), see
 * client/common/credential-provider.jsx.
 *
 * A client-only instance lists relative files in electerm.assets.css and .js.
 * Its scripts run in order in a worker and use electerm.onTabOpen(fn),
 * electerm.onTabStatusChange(fn), and electerm.closeTab(id).
 * Both subscriptions return an unsubscribe function and receive a snapshot
 * with the tab's public fields at the top level (see widget-tab-events.js).
 * Use electerm.addEventListener(type, fn, options) and removeEventListener
 * with standard CustomEvents. tabOpen and tabStatusChange carry the public
 * tab in event.detail. bookmarkOpen fires after a bookmark picker opens a
 * tab and carries { bookmarkId, tabId, panel? }. A panel has a type (e.g.
 * 'addTabMenu') and an id valid for that opening. closePanel(id) dismisses it.
 * electerm.onThemeApply(({ id, themeConfig, uiThemeConfig, settings }) => patch)
 * returns an unsubscribe function. Only assets.settings fields reach the hook.
 * Return partial themeConfig and/or uiThemeConfig color maps to override
 * the running theme without editing the saved theme.
 *
 * `electerm.styles: ["style.css"]` is the whole widget for a restyling one: the
 * host reads those files and hands them to the renderer for as long as an
 * instance runs, so there is no server script, and it works in the web app too
 * (app/widgets/css-bus.js + client/common/widget-style-host.js). A widget that
 * declares styles may omit `main` entirely; one that wants to change its css at
 * runtime keeps a main and calls api.css.apply() from `@electerm/widget-api`
 * (app/widgets/api.js) — the only module a widget's server script is allowed to
 * use to reach the host.
 *
 * A run or action result can offer an `aiConfig`. Applying the offer in
 * the widget panel selects a matching saved AI configuration or creates one
 * from the fields allowed in ./ai-config.js. A new configuration uses the
 * current role and language. An omitted or empty API key or proxy stays empty.
 *
 * `bookmarks` in an action result is the same kind of offer: `{ bookmarks,
 * bookmarkGroups }`, the shape of electerm's own bookmark export, listed with
 * a count and imported only when the user presses the button — a bare bookmark
 * array is accepted as well, with `bookmarkGroups` beside it in the result. It
 * goes through the regular bookmark import, so a category with an id that
 * already exists is merged into, and category-less bookmarks land in a new one.
 * Config-mode action results only: a run result carrying `bookmarks` is
 * ignored.
 *
 * `electerm.i18n: { "zh_cn": { name, description, submitLabel, configs } }`
 * carries a widget's own translations. The manifest stays English as the base;
 * the renderer picks a locale from window.store.config.language and applies the
 * display strings (see client/common/widget-i18n.js). Only text is copied here,
 * so a translation cannot add configs, entries or behaviour.
 *
 * Metadata is read from package.json only: listing a widget must never execute
 * its code, so a broken widget still shows up (as an error) instead of taking
 * the whole list down.
 *
 * A widget folder can come from the user's disk or from a git repository
 * (github.com / atomgit.com, see ./widget-source.js); both are installed by
 * `importWidget`, so the rules below hold for either.
 */

const { randomUUID } = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { assetFiles } = require('./client-assets')
const {
  getUserWidgetDir,
  ensureUserWidgetDir,
  isValidWidgetId,
  resolveUserWidgetDir,
  isInside
} = require('./paths')
// only used by importWidgetFromSource, and it pulls in axios/tar lazily
const { fetchWidgetSource } = require('./widget-source')

const WORKER_DEFAULT_ENTRY = 'index.js'
const WIDGET_TYPES = ['once', 'instance', 'frontend']
const CONFIG_TYPES = ['string', 'textarea', 'number', 'boolean', 'password', 'file', 'directory', 'select', 'color']
const DEFAULT_ACTION = 'run'
const ACTION_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/
// never copied on install, never served by the widget protocol
const IGNORED_DIRS = new Set(['.git'])

function readJSON (file) {
  let source
  try {
    source = fs.readFileSync(file, 'utf8')
  } catch (e) {
    throw new Error(`cannot read ${path.basename(file)}: ${e.message}`)
  }
  try {
    return JSON.parse(source)
  } catch (e) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${e.message}`)
  }
}

// `My Widget@1` -> `my-widget-1`; the id doubles as a folder name and as the
// host part of electerm-widget://<id>/, so it is kept strictly to [a-z0-9-].
function normalizeWidgetId (name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function sanitizeChoices (choices) {
  if (!Array.isArray(choices)) {
    return undefined
  }
  const list = choices
    .map(choice => (
      choice && typeof choice === 'object'
        ? { label: String(choice.label == null ? choice.value : choice.label), value: String(choice.value) }
        : { label: String(choice), value: String(choice) }
    ))
    .filter(choice => choice.value !== 'undefined')
  return list.length ? list : undefined
}

function widgetColor (value, fallback = '#000000') {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback
}

/**
 * One config entry becomes one form row.
 *
 * `name` is the storage key (same field built-in widgets use); `label` is what
 * the user reads. Everything else is presentation, and only known keys are
 * copied, so a package.json cannot smuggle props into the antd controls.
 */
function sanitizeConfigs (configs) {
  if (!Array.isArray(configs)) {
    return []
  }
  return configs
    .filter(item => item && typeof item.name === 'string' && item.name)
    .map(item => {
      const type = CONFIG_TYPES.includes(item.type) ? item.type : 'string'
      const res = {
        name: item.name,
        label: typeof item.label === 'string' && item.label ? item.label : item.name,
        type,
        description: typeof item.description === 'string' ? item.description : '',
        placeholder: typeof item.placeholder === 'string' ? item.placeholder : '',
        required: !!item.required,
        default: item.default
      }
      // A native color input shows black for an absent or invalid value.
      // Keep the untouched form value and auto-run settings in sync with it.
      if (type === 'color') res.default = widgetColor(item.default)
      const choices = sanitizeChoices(item.choices)
      if (choices) {
        res.choices = choices
      }
      if (type === 'file' && Array.isArray(item.filters)) {
        const filters = item.filters
          .filter(filter => filter && typeof filter.name === 'string' && Array.isArray(filter.extensions))
          .map(filter => ({
            name: filter.name,
            extensions: filter.extensions.map(String)
          }))
        if (filters.length) {
          res.filters = filters
        }
      }
      return res
    })
}

// Stylesheets a declarative widget ships (`electerm.styles`): the host reads
// and applies them, so the widget needs no server script at all. Resolved and
// checked here, at manifest time, so a typo reads as a broken widget instead of
// a silently unstyled app.
// Display strings a widget translates in its own package.json. Keys are
// electerm locale codes (en_us, zh_cn, ...); configs are keyed by field name so
// renaming a config cannot silently inherit the wrong label.
const LOCALE_RE = /^[a-z]{2}_[a-z]{2}$/
const CONFIG_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const I18N_TEXT = ['name', 'description', 'submitLabel']
const I18N_CONFIG_TEXT = ['label', 'description', 'placeholder']

function clipped (value, max) {
  return typeof value === 'string' && value ? value.slice(0, max) : ''
}

function sanitizeI18n (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const out = {}
  for (const lang of Object.keys(value)) {
    const raw = value[lang]
    if (!LOCALE_RE.test(lang) || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
      continue
    }
    const item = {}
    for (const key of I18N_TEXT) {
      const text = clipped(raw[key], key === 'description' ? 2000 : 300)
      if (text) {
        item[key] = text
      }
    }
    if (raw.configs && typeof raw.configs === 'object' && !Array.isArray(raw.configs)) {
      const configs = {}
      for (const name of Object.keys(raw.configs)) {
        const conf = raw.configs[name]
        if (!CONFIG_NAME_RE.test(name) || !conf || typeof conf !== 'object' || Array.isArray(conf)) {
          continue
        }
        const patch = {}
        for (const key of I18N_CONFIG_TEXT) {
          const text = clipped(conf[key], 2000)
          if (text) {
            patch[key] = text
          }
        }
        if (conf.choices && typeof conf.choices === 'object' && !Array.isArray(conf.choices)) {
          const choices = {}
          for (const val of Object.keys(conf.choices)) {
            const label = clipped(conf.choices[val], 200)
            if (label) {
              choices[val] = label
            }
          }
          if (Object.keys(choices).length) {
            patch.choices = choices
          }
        }
        if (Object.keys(patch).length) {
          configs[name] = patch
        }
      }
      if (Object.keys(configs).length) {
        item.configs = configs
      }
    }
    if (Object.keys(item).length) {
      out[lang] = item
    }
  }
  return out
}

function sanitizeStyles (dir, value) {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .filter(rel => typeof rel === 'string' && rel.trim())
    .map(rel => rel.trim())
    .map(rel => {
      const file = path.resolve(dir, rel)
      if (!isInside(dir, file)) {
        throw new Error(`style file must stay inside the widget folder: ${rel}`)
      }
      if (!fs.existsSync(file)) {
        throw new Error(`style file not found: ${rel}`)
      }
      return rel
    })
}

// { get, save } export names of a password manager widget, `save` optional
function sanitizeCredentialProvider (conf) {
  if (!conf || typeof conf !== 'object') {
    return undefined
  }
  const name = v => typeof v === 'string' && ACTION_NAME.test(v) ? v : ''
  const get = name(conf.get)
  return get ? { get, save: name(conf.save) } : undefined
}

function errorEntry (id, message) {
  const safeId = isValidWidgetId(id) ? id : (normalizeWidgetId(id) || 'widget')
  return {
    id: safeId,
    builtin: false,
    state: 'error',
    error: message,
    info: {
      name: id,
      description: message,
      version: '0.0.0',
      author: '',
      type: 'frontend',
      builtin: false,
      singleInstance: false,
      autoRun: false,
      configs: [],
      ui: '',
      styles: [],
      action: DEFAULT_ACTION,
      submitLabel: '',
      i18n: {},
      persist: false
    }
  }
}

function mainEntry (pkg, conf) {
  if (conf.assets) {
    return ''
  }
  if (typeof pkg.main === 'string' && pkg.main) {
    return pkg.main
  }
  return conf.ui || (Array.isArray(conf.styles) && conf.styles.length)
    ? ''
    : WORKER_DEFAULT_ENTRY
}

// Resolve one folder into a registry entry. Throws with a readable message so
// the caller can list the widget as broken rather than drop it silently.
function readWidget (dir, folderName) {
  const pkgFile = path.join(dir, 'package.json')
  if (!fs.existsSync(pkgFile)) {
    return null
  }
  const pkg = readJSON(pkgFile)
  const conf = pkg.electerm && typeof pkg.electerm === 'object' ? pkg.electerm : {}

  const id = typeof conf.id === 'string' && conf.id ? conf.id : folderName
  if (id !== folderName) {
    throw new Error(`widget id "${id}" does not match its folder name "${folderName}"`)
  }

  const ui = typeof conf.ui === 'string' ? conf.ui.trim() : ''
  const styles = sanitizeStyles(dir, conf.styles)
  const type = conf.type || (ui ? 'frontend' : 'instance')
  if (!WIDGET_TYPES.includes(type)) {
    throw new Error(`invalid widget type "${type}" (expected one of ${WIDGET_TYPES.join(', ')})`)
  }

  // A widget with stylesheets and no script is complete: electerm applies the
  // css itself (load-widget.js runDeclarativeWidget). `main` stays the default
  // entry when it is declared, and when the folder has always relied on
  // index.js, so nothing that worked before changes.
  const main = mainEntry(pkg, { ui, assets: conf.assets, styles })
  if (main) {
    const mainPath = path.resolve(dir, main)
    if (!isInside(dir, mainPath)) {
      throw new Error(`main entry must stay inside the widget folder: ${main}`)
    }
    if (!fs.existsSync(mainPath)) {
      throw new Error(`widget entry not found: ${main}`)
    }
  }
  if (ui) {
    const uiPath = path.resolve(dir, ui)
    if (!isInside(dir, uiPath)) {
      throw new Error(`ui entry must stay inside the widget folder: ${ui}`)
    }
    if (!fs.existsSync(uiPath)) {
      throw new Error(`widget ui not found: ${ui}`)
    }
  }
  if (conf.assets) {
    if (pkg.main || ui || type !== 'instance') {
      throw new Error('client assets require an instance without main or ui')
    }
    assetFiles(dir, conf.assets)
    const settings = conf.assets.settings ?? []
    const configs = sanitizeConfigs(conf.configs)
    if (!Array.isArray(settings) || settings.some(name => !configs.some(field =>
      field.name === name && /^[a-zA-Z][a-zA-Z0-9-]*$/.test(name) &&
      ['boolean', 'select', 'number', 'color'].includes(field.type)
    ))) {
      throw new Error('asset settings must name boolean, select, number, or color fields')
    }
  }

  const author = conf.author || (typeof pkg.author === 'string'
    ? pkg.author
    : (pkg.author && pkg.author.name) || '')
  // Config mode: no ui file, the host renders the form from configs and calls
  // this main-process export on submit. Invalid names fall back instead of
  // failing the widget, since the action is only reachable at submit time.
  const action = typeof conf.action === 'string' && ACTION_NAME.test(conf.action)
    ? conf.action
    : DEFAULT_ACTION

  return {
    id,
    builtin: false,
    state: 'ok',
    info: {
      name: conf.name || pkg.displayName || pkg.name || id,
      description: conf.description || pkg.description || '',
      version: conf.version || pkg.version || '0.0.0',
      author,
      homepage: conf.homepage || pkg.homepage || '',
      type,
      builtin: false,
      singleInstance: !!conf.singleInstance,
      // A widget that ships its own UI has no generated run form to tick
      // "Start with electerm" in. Declaring it in the manifest lets the panel
      // start the instance on its own and register it for autorun (see
      // client/components/widgets/custom-widget-panel.jsx).
      autoRun: !!conf.autoRun,
      configs: sanitizeConfigs(conf.configs),
      // relative to the widget folder; the renderer builds
      // electerm-widget://<id>/<ui> out of it
      ui,
      hasClientAssets: !!conf.assets,
      assetCss: conf.assets?.css || [],
      assetScripts: !!conf.assets?.js?.length,
      assetSettings: conf.assets?.settings || [],
      // stylesheets the host applies to the app for as long as an instance
      // runs — the no-script way to restyle electerm, on desktop and on web
      styles,
      action,
      submitLabel: typeof conf.submitLabel === 'string' ? conf.submitLabel : '',
      i18n: sanitizeI18n(conf.i18n),
      // Remember the values this form was last used with, so a second visit
      // does not have to be typed in again (client/common/widget-form-memory.js).
      // On by default; `persist: false` opts out. Passwords and generated
      // secrets are never stored either way.
      persist: conf.persist !== false,
      credentialProvider: sanitizeCredentialProvider(conf.credentialProvider)
    }
  }
}

function listUserWidgets () {
  let root
  try {
    root = ensureUserWidgetDir()
  } catch (e) {
    console.error('Failed to create user widget directory:', e)
    return []
  }
  let names = []
  try {
    names = fs.readdirSync(root)
  } catch (e) {
    console.error(`Failed to read user widget directory ${root}:`, e)
    return []
  }
  const res = []
  for (const name of names) {
    if (name.startsWith('.')) {
      continue
    }
    const dir = path.join(root, name)
    try {
      if (!fs.statSync(dir).isDirectory()) {
        continue
      }
      const entry = readWidget(dir, name)
      // no package.json: not a widget, just a folder someone keeps here
      if (entry) {
        res.push(entry)
      }
    } catch (error) {
      console.error(`Error loading user widget ${name}:`, error)
      res.push(errorEntry(name, error.message))
    }
  }
  return res
}

// '' for a declarative widget (styles only, no server script): there is
// nothing to require, and the caller must not try.
function resolveUserWidgetEntry (id) {
  const dir = resolveUserWidgetDir(id)
  const pkgFile = path.join(dir, 'package.json')
  if (!fs.existsSync(pkgFile)) {
    throw new Error(`Widget ${id} not found`)
  }
  const pkg = readJSON(pkgFile)
  const conf = pkg.electerm && typeof pkg.electerm === 'object' ? pkg.electerm : {}
  const main = mainEntry(pkg, conf)
  if (!main) {
    return ''
  }
  const entry = path.resolve(dir, main)
  if (!isInside(dir, entry)) {
    throw new Error(`Invalid widget ID: ${id}`)
  }
  if (!fs.existsSync(entry)) {
    throw new Error(`Widget ${id} entry not found: ${main}`)
  }
  return entry
}

function isUserWidget (id) {
  try {
    return fs.existsSync(path.join(resolveUserWidgetDir(id), 'package.json'))
  } catch (e) {
    return false
  }
}

// Drop every module loaded out of this widget folder, helpers included: after
// an import that overwrites a widget, requiring only the entry file fresh would
// leave its helper modules stale.
function purgeRequireCache (dir) {
  const prefix = path.resolve(dir) + path.sep
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(prefix)) {
      delete require.cache[key]
    }
  }
}

function copyInto (from, to) {
  fs.cpSync(from, to, {
    recursive: true,
    filter: (src) => !IGNORED_DIRS.has(path.basename(src))
  })
}

/**
 * Install a widget folder into <data dir>/widgets/<id>/.
 *
 * Returns { id } on success, or { needOverwrite: true, id } when a widget with
 * that id is already installed and `overwrite` was not requested, so the caller
 * can ask the user instead of silently replacing their copy.
 */
function importWidget (srcDir, overwrite = false) {
  if (typeof srcDir !== 'string' || !srcDir) {
    throw new Error('no widget folder given')
  }
  const source = path.resolve(srcDir)
  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error(`not a folder: ${srcDir}`)
  }
  const pkgFile = path.join(source, 'package.json')
  if (!fs.existsSync(pkgFile)) {
    throw new Error('the folder has no package.json, it is not an electerm widget')
  }
  const pkg = readJSON(pkgFile)
  const conf = pkg.electerm && typeof pkg.electerm === 'object' ? pkg.electerm : {}
  const id = normalizeWidgetId(
    conf.id || pkg.name || path.basename(source)
  )
  if (!isValidWidgetId(id)) {
    throw new Error(
      `cannot derive a widget id from "${conf.id || pkg.name || path.basename(source)}", ` +
      'use lower case letters, digits and dashes only'
    )
  }
  // Validate before copying: a folder that cannot load would otherwise land in
  // the widgets dir and linger there as an error entry.
  readWidget(source, id)

  ensureUserWidgetDir()
  const target = resolveUserWidgetDir(id)
  if (fs.existsSync(target)) {
    if (!overwrite) {
      return { id, needOverwrite: true }
    }
    fs.rmSync(target, { recursive: true, force: true })
  }
  copyInto(source, target)
  purgeRequireCache(target)
  return { id, success: true }
}

/**
 * Install a widget straight from a git host (github.com / atomgit.com).
 *
 * The repo is downloaded into a temp folder, the widget folder inside it is
 * resolved from its package.json, and the copy is then the same `importWidget`
 * call a local folder goes through — one install path, one set of rules.
 * `needOverwrite` comes back as-is, so the caller can ask and call again with
 * `overwrite: true` (which re-downloads: the user is likely re-importing to pick
 * up a newer version anyway).
 */
async function importWidgetFromSource (input, overwrite = false) {
  const { dir, source, cleanup } = await fetchWidgetSource(input)
  try {
    return {
      ...importWidget(dir, overwrite),
      source: source.label
    }
  } finally {
    cleanup()
  }
}

// The model supplies only the page. Keep file names, identity and the
// frontend-only manifest under host control, even after source edits.
function installGeneratedWidget (name, html) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('Give the widget a name')
  }
  if (typeof html !== 'string' || !/<html\b/i.test(html) || !/<\/html>\s*$/i.test(html)) {
    throw new Error('Expected a complete HTML document')
  }
  const id = 'ai-' + randomUUID()
  const pkg = {
    name: id,
    version: '1.0.0',
    electerm: { id, name: name.trim(), type: 'frontend', ui: 'index.html' }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-widget-'))
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
    fs.writeFileSync(path.join(dir, 'index.html'), html)
    return importWidget(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function removeUserWidget (id) {
  const dir = resolveUserWidgetDir(id)
  if (!fs.existsSync(dir)) {
    throw new Error(`Widget ${id} not found`)
  }
  fs.rmSync(dir, { recursive: true, force: true })
  purgeRequireCache(dir)
  return { id, success: true }
}

module.exports = {
  listUserWidgets,
  resolveUserWidgetEntry,
  isUserWidget,
  purgeRequireCache,
  importWidget,
  importWidgetFromSource,
  installGeneratedWidget,
  removeUserWidget,
  normalizeWidgetId,
  widgetColor,
  getUserWidgetDir,
  sanitizeCredentialProvider
}
