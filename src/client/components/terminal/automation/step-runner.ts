// Runs quick command steps against one terminal. The caller binds `send`
// and `isAlive` to the tab the run started in, so the run never follows
// the user to another tab and ends when its tab closes.
//
// Step shapes:
//   { type: 'text', value: 'show run', enter: true, delay: 100 }
//   { type: 'key', value: 'Ctrl+C', repeat: 1, delay: 0 }
//   { type: 'wait', value: 'Password:', timeout: 10000, delay: 0 }
//   { type: 'prompt', value: 'Password', hidden: true, enter: true, delay: 0 }
// `delay` is the wait in milliseconds before the step is sent. A wait step
// sends nothing. It waits until `watchText(value)` finds the text, and ends
// the run with status 'timeout' when `timeout` ms pass first. A timeout of
// 0 waits until the text shows up, the run is stopped or the tab closes.
// A prompt step asks the user for a value with `askInput(step, index)` and
// sends it, with Enter unless `enter` is false. The answer is typed into the
// terminal right there, like someone typing at the prompt: it is not saved
// and later steps cannot use it. Cancelling the question ends the run with
// status 'cancelled'.
import { keySequence } from './key-sequences.ts'

import type { quickCommandSteps } from '../../../common/quick-command-steps'

type Step = ReturnType<typeof quickCommandSteps>[number]
export type PromptStep = Extract<Step, { type: 'prompt' }>
export type AskInput = (step: PromptStep, index: number) => { answer: Promise<string | null>, cancel(): void }

export type StepResult = { index: number } & (
  | { status: 'error', error: unknown }
  | { status: 'stopped' | 'done' | 'timeout' | 'closed' | 'cancelled' }
)

interface StepOptions {
  send?(data: string): void
  isAlive?(): boolean
  resolveText?(text: string): string | Promise<string>
  getKeyOptions?(): { applicationCursor?: boolean }
  watchText?(text: string): { found: Promise<void>, cancel(): void }
  askInput?: AskInput
  onStep?(index: number, step: Step): void
}

function toCount (n: number | undefined, fallback: number) {
  const v = Math.floor(Number(n))
  return Number.isFinite(v) && v > 0 ? v : fallback
}

export function runSteps (steps: readonly Step[], {
  send = () => { throw new Error('Sending a quick command requires a terminal') },
  isAlive = () => true,
  resolveText = text => text,
  getKeyOptions = () => ({}),
  watchText,
  askInput,
  onStep
}: StepOptions = {}) {
  let stopped = false
  let wake: (() => void) | null = null

  function sleep (ms: number) {
    return new Promise<void>(resolve => {
      const timer = setTimeout(done, ms)
      function done () {
        clearTimeout(timer)
        wake = null
        resolve()
      }
      wake = done
    })
  }

  // resolves true when the text shows up, false on timeout, stop or close
  function waitText (text: string, timeout: number, watch: NonNullable<StepOptions['watchText']>) {
    return new Promise<boolean>(resolve => {
      const w = watch(text)
      const timer = timeout ? setTimeout(() => done(false), timeout) : undefined
      const alive = setInterval(() => {
        if (!isAlive()) {
          done(false)
        }
      }, 1000)
      function done (found: boolean) {
        clearTimeout(timer)
        clearInterval(alive)
        w.cancel()
        wake = null
        resolve(found)
      }
      w.found.then(() => done(true))
      wake = () => done(false)
    })
  }

  // resolves with the answer, or null on cancel, stop or close
  function ask (step: PromptStep, index: number, prompt: AskInput) {
    return new Promise<string | null>(resolve => {
      const a = prompt(step, index)
      let finished = false
      const alive = setInterval(() => {
        if (!isAlive()) {
          done(null)
        }
      }, 1000)
      function done (value: string | null) {
        if (finished) {
          return
        }
        finished = true
        clearInterval(alive)
        a.cancel()
        wake = null
        resolve(value)
      }
      a.answer.then(done)
      wake = () => done(null)
    })
  }

  function stateAt (index: number): StepResult | null {
    if (stopped) {
      return { status: 'stopped', index }
    }
    if (!isAlive()) {
      return { status: 'closed', index }
    }
    return null
  }

  function sendText (text: string, enter: boolean) {
    if (enter) {
      send(text + '\r')
      return
    }
    // Clipboard expansion can introduce Enter even when the saved step is a single line.
    const lineBreak = text.search(/[\r\n]/)
    if (lineBreak !== -1) {
      if (/[^\r\n]/.test(text.slice(lineBreak))) {
        throw new Error('Quick command steps with Enter disabled require a single line of text')
      }
      text = text.slice(0, lineBreak)
    }
    if (text) send(text)
  }

  // returns why the run has to end, or nothing to go on
  async function runStep (step: Step, index: number): Promise<'stopped' | 'timeout' | 'cancelled' | undefined> {
    if (step.type === 'text') {
      const text = await resolveText(step.value || '')
      // resolving templates can be async (clipboard), recheck before sending
      if (stopped || !isAlive()) {
        return 'stopped'
      }
      sendText(text, step.enter)
    } else if (step.type === 'key') {
      const seq = keySequence(step.value, getKeyOptions())
      if (seq) {
        send(seq.repeat(toCount(step.repeat, 1)))
      }
    } else if (step.type === 'wait' && watchText) {
      // a wait with nothing to wait for, e.g. an old saved step, is skipped
      if (!step.value) {
        return
      }
      const timeout = Math.max(0, Math.floor(Number(step.timeout)) || 0)
      if (!await waitText(step.value, timeout, watchText)) {
        return 'timeout'
      }
    } else if (step.type === 'prompt' && askInput) {
      const value = await ask(step, index, askInput)
      if (value === null || stopped || !isAlive()) {
        return 'cancelled'
      }
      sendText(value, step.enter)
    }
    return undefined
  }

  async function run (): Promise<StepResult> {
    const list = steps || []
    for (let i = 0; i < list.length; i++) {
      const step = list[i] || {}
      const ms = toCount(step.delay, 0)
      if (ms) {
        await sleep(ms)
      }
      const before = stateAt(i)
      if (before) {
        return before
      }
      if (onStep) {
        onStep(i, step)
      }
      try {
        const failed = await runStep(step, i)
        if (failed) {
          return stateAt(i) || { status: failed, index: i }
        }
      } catch (error) {
        return { status: 'error', index: i, error }
      }
    }
    return stateAt(list.length) || { status: 'done', index: list.length }
  }

  return {
    stop () {
      stopped = true
      if (wake) {
        wake()
      }
    },
    // start on a microtask so a stop() right after runSteps() sends nothing
    done: Promise.resolve().then(run)
  }
}
