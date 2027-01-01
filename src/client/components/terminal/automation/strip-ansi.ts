/* eslint-disable no-control-regex */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g
const OTHER = /\x1b[@-Z\\-_]/g
// Only ignore styling, bracketed paste mode, read-only terminal queries,
// titles and shell.js metadata. A silent command can emit E, C, D, P and A
// on one line. Keep unknown controls so Expect rejects the entire line.
const promptControl = /\x1b(?:\[([0-?]*[ -/]*[@-~])|\]([^\p{Cc}]*)(?:\x07|\x1b\\)|P\$q(?:[mr]|"[pq]| q)\x1b\\)/gu
const promptCsi = /^(?:[\d;:]*m|\?2004[hl]|>?0?c|>0?q|5n|\??6n|\??\d+\$p|\?996n|\?u|1[468]t)$/
const promptMetadata = /^(?:[012];|633;(?:[ABC]$|D;\d+$|E;|P;Cwd=)|(?:1[012]|4;\d+);\?$)/
const partialPromptControl = /\x1b(?:\[[0-?]*[ -/]*|[\]P][^\p{Cc}]*\x1b?)?$/u

export function promptText (raw: string) {
  const partial = partialPromptControl.exec(raw)
  const complete = partial ? raw.slice(0, partial.index) : raw
  const text = complete.replace(promptControl, (control, csi: string | undefined, osc: string | undefined) => {
    if (csi && !promptCsi.test(csi)) return control
    if (osc !== undefined && !promptMetadata.test(osc)) return control
    return ''
  })
  return { text, incomplete: !!partial }
}

export const stripAnsi = (s: string) => {
  if (!s) {
    return ''
  }
  return s.replace(OSC, '').replace(CSI, '').replace(OTHER, '')
}

// \r not followed by \n is treated as line break (progress bar scenes)
export const normalizeCR = (s: string) => {
  if (!s) {
    return ''
  }
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

// a trailing escape sequence that is not finished yet
const partialEscape = /^\x1b(?:\[[0-?]*[ -/]*|O|[@-Z\\-_]?|][^\x07\x1b]*)$/
// a held back sequence that never ends must not grow without limit
const maxCarry = 1024

// Stateful decoder for a stream that arrives in chunks. An escape sequence
// split across two chunks is held back and joined with the next one first:
// ssh output often breaks a color code in the middle, and half a sequence
// would otherwise stay in the text as junk (and break matching on it).
export function createAnsiDecoder () {
  let carry = ''
  return {
    get carry () { return carry },
    // returns the text of this chunk, colors already stripped
    push (s: string) {
      if (!s) {
        return ''
      }
      const str = carry + s
      carry = ''
      const esc = str.lastIndexOf('\x1b')
      if (esc >= 0) {
        const tail = str.slice(esc)
        if (tail.length <= maxCarry && partialEscape.test(tail)) {
          carry = tail
          return stripAnsi(str.slice(0, esc))
        }
      }
      return stripAnsi(str)
    },
    // drops a held back sequence, for example after the stream is reset
    reset () {
      carry = ''
    }
  }
}
