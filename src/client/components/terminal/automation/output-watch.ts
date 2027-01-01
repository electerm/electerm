// Watches one terminal's output for text, for wait steps in quick commands.
//
// Only output that arrives after the last mark() counts, and mark() is
// called each time a step is sent, so a wait step never matches the prompt
// that was already on screen. Text is matched without colors and without
// regard to case. A match uses up the output up to its end, so two wait
// steps in a row need two separate matches.
//
// Colors are stripped by createAnsiDecoder, which also joins escape
// sequences split across chunks (ssh output often breaks a color code in
// the middle).
import { normalizeCR, createAnsiDecoder } from './strip-ansi.ts'

interface Watcher {
  text: string
  resolve(): void
}

const maxBuffer = 65536

export function createOutputWatch () {
  let buf = ''
  const decoder = createAnsiDecoder()
  const watchers = new Set<Watcher>()

  function scan () {
    if (!watchers.size) {
      return
    }
    const hay = buf.toLowerCase()
    for (const w of [...watchers]) {
      const at = hay.indexOf(w.text)
      if (at < 0) {
        continue
      }
      watchers.delete(w)
      buf = buf.slice(at + w.text.length)
      w.resolve()
    }
  }

  return {
    push (str: string) {
      if (!str) {
        return
      }
      buf += normalizeCR(decoder.push(str))
      if (buf.length > maxBuffer) {
        buf = buf.slice(-maxBuffer)
      }
      scan()
    },
    mark () {
      buf = ''
      decoder.reset()
    },
    // resolves when the text shows up, cancel() drops the watch
    watch (text: string) {
      const needle = normalizeCR(String(text || '')).toLowerCase()
      if (!needle) {
        // nothing to wait for: resolve at once instead of matching ''
        return {
          found: Promise.resolve(),
          cancel () {}
        }
      }
      let w: Watcher
      const found = new Promise<void>(resolve => {
        w = { text: needle, resolve }
        watchers.add(w)
      })
      scan()
      return {
        found,
        cancel () {
          watchers.delete(w)
        }
      }
    }
  }
}
