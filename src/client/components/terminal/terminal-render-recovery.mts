import type { WebglAddon } from '@xterm/addon-webgl'
import type { IDisposable, Terminal } from '@xterm/xterm'

// These xterm internals may be absent before activation or after disposal.
export interface RendererAddon extends WebglAddon {
  _renderer?: {
    _gl?: globalThis.WebGL2RenderingContext & { canvas: globalThis.HTMLCanvasElement }
    _devicePixelRatio?: number
    _charAtlas?: { pages: { version: number }[], pageLayoutVersion: number }
    _glyphRenderer?: {
      value?: { invalidateAtlasTextures?(): void, _atlasTextures?: { version: number }[] }
    }
  }
}

interface WebglActivation {
  webglAddon: RendererAddon
  contextLossDisposable: IDisposable | null
}

interface WebglOptions {
  loadWebglAddon(): Promise<typeof WebglAddon>
  term: Pick<Terminal, 'loadAddon'>
  onContextLost?(event: Event): void
  isCurrent(): boolean
  onActivated?(activation: WebglActivation): void
  onError?(error: unknown): void
}

interface WebglDisposal {
  webglAddon?: RendererAddon | null
  contextLossDisposable?: IDisposable | null
  releaseContext?: boolean
  onError?(error: unknown): void
}

type FocusSource = 'focus' | 'tab-visible'
interface RecoverableTerminal {
  onClose?: boolean
  isElementVisible?(): boolean
  onWindowFocus?(shouldFocus: boolean, source: FocusSource): void
  term?: Pick<Terminal, 'focus'> | null
}

// A late connection or window refresh must not steal the search field's focus.
export function focusTerminalUnlessSearching (term: Pick<Terminal, 'element' | 'focus'>) {
  const active = term.element?.ownerDocument.activeElement
  if (active?.closest('.term-search-wrap')) return
  // Switching to another visible session must still focus its terminal.
  if (active?.closest('.sftp-keyword-bar') && active.closest('.session-wrap')?.contains(term.element ?? null)) return
  term.focus()
}

export function refreshTerminalAfterWindowFocus (term: Terminal | null | undefined, shouldFocus = true) {
  if (!term) {
    return
  }
  if (shouldFocus) {
    focusTerminalUnlessSearching(term)
  }
  term.refresh(0, term.rows - 1)
}

export function disposeWebglAddon ({
  webglAddon,
  contextLossDisposable,
  releaseContext = true,
  onError = () => {}
}: WebglDisposal = {}) {
  const gl = webglAddon?._renderer?._gl
  const safely = (operation: () => void) => {
    try {
      operation()
    } catch (error) {
      onError(error)
    }
  }
  safely(() => contextLossDisposable?.dispose?.())
  safely(() => webglAddon?.dispose?.())
  if (releaseContext) {
    safely(() => gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.())
  }
}

/**
 * Watches the raw `webglcontextlost` event on xterm's canvas. The locked xterm
 * version already registers its own `webglcontextlost` listener (which calls
 * preventDefault) and its 3s onContextLoss timer when the renderer is
 * constructed; this listener deliberately does not replace or reimplement that
 * upstream policy — it exists so electerm learns about the loss synchronously.
 * On loss we dispose the addon in the same tick, and that dispose clears
 * xterm's timer and removes its listener. A restored context can still leave
 * the renderer permanently black, so electerm tears the addon down and rebuilds
 * the terminal instead of waiting for a restore.
 *
 * xterm exposes no public loss event, so this reads the same private
 * `_renderer._gl` the upstream context-release fix relies on.
 */
export function attachContextLossListener (webglAddon: RendererAddon | undefined, onLost?: WebglOptions['onContextLost']) {
  const canvas = webglAddon?._renderer?._gl?.canvas
  if (!canvas?.addEventListener) {
    return null
  }
  const handler = (event: Event) => onLost?.(event)
  canvas.addEventListener('webglcontextlost', handler)
  return {
    dispose: () => canvas.removeEventListener('webglcontextlost', handler)
  }
}

export async function activateWebglAddon ({
  loadWebglAddon,
  term,
  onContextLost,
  isCurrent,
  onActivated,
  onError
}: WebglOptions) {
  const WebglAddon = await loadWebglAddon()
  if (!isCurrent()) {
    return null
  }
  const webglAddon = new WebglAddon()
  let contextLossDisposable
  try {
    term.loadAddon(webglAddon)
    contextLossDisposable = attachContextLossListener(webglAddon, onContextLost)
    if (!isCurrent()) {
      disposeWebglAddon({ webglAddon, contextLossDisposable, onError })
      return null
    }
    const result = { webglAddon, contextLossDisposable }
    onActivated?.(result)
    return result
  } catch (error) {
    disposeWebglAddon({ webglAddon, contextLossDisposable, onError })
    throw error
  }
}

export function invalidateWebglGlyphTextures (webglAddon?: RendererAddon | null) {
  const glyphRenderer = webglAddon?._renderer?._glyphRenderer?.value
  const invalidate = glyphRenderer?.invalidateAtlasTextures
  if (typeof invalidate !== 'function') {
    return false
  }
  invalidate.call(glyphRenderer)
  return true
}

export function recoverVisibleTerminals (
  terminalIds: readonly (string | undefined)[],
  getTerminal: (id: string) => RecoverableTerminal | undefined,
  activeTerminalId?: string,
  source: FocusSource = 'focus'
) {
  let recovered = 0
  const ids = [...new Set(terminalIds.filter((id): id is string => !!id))]
  const focusId = activeTerminalId || ids[0]
  for (const id of ids) {
    const terminal = getTerminal(id)
    if (!terminal || terminal.onClose || terminal.isElementVisible?.() === false) {
      continue
    }
    const shouldFocus = id === focusId
    if (typeof terminal.onWindowFocus === 'function') {
      terminal.onWindowFocus(shouldFocus, source)
    } else if (shouldFocus) {
      terminal.term?.focus?.()
    }
    recovered++
  }
  return recovered
}
