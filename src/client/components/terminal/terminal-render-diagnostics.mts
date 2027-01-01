// The enum values come from the sibling modules instead of being restated
// here, so they cannot drift. Both are import-free, so there is no cycle.
import { rendererStates, type RendererState } from './terminal-render-lifecycle.mts'
import { webglCircuitStates, type WebglCircuitState } from './terminal-webgl-circuit-breaker.mts'
import type { RendererAddon } from './terminal-render-recovery.mts'
import type { Terminal } from '@xterm/xterm'

interface RenderOwner {
  term?: null | Pick<Terminal, 'rows' | 'cols'> & {
    _core?: {
      _renderService?: {
        _renderer?: { value?: object }
        _isPaused?: boolean
        _needsFullRefresh?: boolean
      }
      coreService?: { decPrivateModes?: { synchronizedOutput?: boolean } }
    }
  }
  domRef?: { current: globalThis.HTMLElement | null }
  props?: { tab?: { id: string }, activeTabId?: string }
  onClose?: boolean
  rendererState?: RendererState
  rendererGeneration?: number
  webglCircuitState?: WebglCircuitState
  webglAddon?: RendererAddon | null
}

const detailFlags = ['shouldFocus', 'invalidated', 'intentionalRelease'] as const
type RenderDetails = Partial<Record<typeof detailFlags[number], boolean>> & { reason?: string }

interface RenderRecord extends RenderDetails {
  schema: number
  build: string
  run: string
  seq: number
  time: string
  terminal: number | null
  event: string
  state: ReturnType<typeof snapshot> | { snapshotUnavailable: true }
  errorType?: string
}

/**
 * Renderer diagnostics are a development aid, not telemetry.
 *
 * In a production build the default sink is a no-op and `logTerminalRender`
 * returns before it reads anything off the terminal, so nothing is serialised,
 * stringified or written to electron-log. A shipped app can turn the same
 * `[terminal-render] {...}` lines back on for a bug report by running
 * `localStorage.electermRenderDebug = '1'` and reloading.
 */
const debugStorageKey = 'electermRenderDebug'

function readDebugFlag () {
  try {
    return window.localStorage.getItem(debugStorageKey) === '1'
  } catch (_) {
    return false
  }
}

// Resolved once: flipping the flag takes a reload, which also keeps the hot
// path down to a single comparison.
const enabled = readDebugFlag()

// Identifiers are only valid for this page lifetime and never carry a real
// session id, host, command or terminal content.
const ids = new WeakMap<object, number>()
let nextId = 0
let sequence = 0
const run = Date.now().toString(36)
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
const flag = (value: unknown) => typeof value === 'boolean' ? value : null
// Only the fixed enums below are allowed through: a caller can never get an
// arbitrary string of its own into a record.
const allowedReasons = new Set([
  'initial',
  'component update',
  'tab visible',
  'tab hidden',
  'window focus',
  'renderer type change',
  'unexpected context loss',
  'circuit tripped',
  // Manual DOM->WebGL reset, passed in by terminal.jsx's circuit subscription
  // when event.type === 'reset'. It is kept apart from 'circuit tripped' on
  // purpose: a reset is a user action, a trip is a failure.
  // New reasons must be added here or the fail-closed check below drops the
  // field without a trace.
  'circuit reset',
  'unmount'
])
// Same for the state fields: a hostname or an error message stuffed into one
// of them still never reaches the log.
const allowedRendererStates = new Set<RendererState | undefined>(Object.values(rendererStates))
const allowedCircuitStates = new Set<WebglCircuitState | undefined>(Object.values(webglCircuitStates))

function idFor (object?: object) {
  if (!object || typeof object !== 'object') return null
  if (!ids.has(object)) ids.set(object, ++nextId)
  return ids.get(object) ?? null
}

function snapshot (owner: RenderOwner) {
  const term = owner.term
  const renderer = owner.webglAddon?._renderer
  const gl = renderer?._gl
  const canvas = gl?.canvas
  const atlas = renderer?._charAtlas
  const textures = renderer?._glyphRenderer?.value?._atlasTextures
  const service = term?._core?._renderService
  const element = owner.domRef?.current
  const doc = element?.ownerDocument
  const win = doc?.defaultView
  return {
    closed: !!owner.onClose,
    // Enum strings only: no tab id, no host, no other caller data.
    rendererState: allowedRendererStates.has(owner.rendererState) ? owner.rendererState : null,
    // Read this as rough progress only: the lifecycle's setState() does not
    // call back when the state is unchanged while generation still increments,
    // so it can lag one or two decisions (see invalidate() in
    // terminal-render-lifecycle.mts). rendererState / circuitState are always
    // accurate.
    rendererGeneration: number(owner.rendererGeneration),
    circuitState: allowedCircuitStates.has(owner.webglCircuitState) ? owner.webglCircuitState : null,
    active: owner.props?.tab?.id != null
      ? owner.props.tab.id === owner.props.activeTabId
      : null,
    visible: !!element && element.clientWidth > 0 && element.clientHeight > 0,
    documentHidden: flag(doc?.hidden),
    documentFocused: doc?.hasFocus?.() ?? null,
    dpr: number(win?.devicePixelRatio),
    rows: number(term?.rows),
    cols: number(term?.cols),
    container: [number(element?.clientWidth), number(element?.clientHeight)],
    webgl: !!renderer,
    rendererMatches: renderer && service?._renderer ? service._renderer.value === renderer : null,
    rendererDpr: number(renderer?._devicePixelRatio),
    context: idFor(gl),
    contextLost: gl?.isContextLost?.() ?? null,
    canvas: [number(canvas?.width), number(canvas?.height)],
    canvasConnected: flag(canvas?.isConnected),
    renderPaused: flag(service?._isPaused),
    needsFullRefresh: flag(service?._needsFullRefresh),
    synchronizedOutput: flag(term?._core?.coreService?.decPrivateModes?.synchronizedOutput),
    atlas: idFor(atlas),
    atlasLayoutVersion: number(atlas?.pageLayoutVersion),
    atlasPages: number(atlas?.pages?.length),
    // Version numbers only: no pixels are read and getError is never called,
    // so the log cannot consume a GL error or force a GPU sync.
    pageVersions: atlas?.pages?.slice(0, 32).map(page => number(page.version)) ?? [],
    textureVersions: textures?.slice(0, 32).map(texture => number(texture.version)) ?? []
  }
}

const consoleSink = (line: string) => console.info(line)

/**
 * @param {object} owner the terminal component instance
 * @param {string} event event name
 * @param {object} details only `reason`, `error`, `shouldFocus`,
 *   `invalidated` and `intentionalRelease` are read; everything else is dropped
 * @param {(line: string) => void} emit sink, overridable so tests can record
 *   without a build flag
 */
export function logTerminalRender (owner: RenderOwner, event: string, details: RenderDetails & { error?: unknown } = {}, emit = consoleSink) {
  // A caller-supplied sink means "record this", which is how the unit tests
  // exercise the formatter on a non-dev build. The gate only applies to the
  // default console sink, so a production build exits here before taking any
  // snapshot of the terminal.
  if (emit === consoleSink && !enabled) return
  // Diagnostics must never break a recovery path. Whitelisted fields only:
  // props and errors are never expanded.
  try {
    let state: RenderRecord['state']
    try {
      state = snapshot(owner)
    } catch (_) {
      state = { snapshotUnavailable: true }
    }
    const record: RenderRecord = {
      schema: 1,
      build: 'glyph-recovery-diag-1',
      run,
      seq: ++sequence,
      time: new Date().toISOString(),
      terminal: idFor(owner),
      event,
      state
    }
    for (const key of detailFlags) {
      if (typeof details[key] === 'boolean') record[key] = details[key]
    }
    const { error, reason } = details
    if (error) {
      const name = typeof error === 'object' && 'name' in error ? error.name : undefined
      record.errorType = typeof name === 'string' && ['TypeError', 'RangeError', 'ReferenceError', 'Error'].includes(name)
        ? name
        : 'Error'
    }
    if (reason && allowedReasons.has(reason)) {
      record.reason = reason
    }
    emit('[terminal-render] ' + JSON.stringify(record))
  } catch (_) {}
}
