/**
 * Turns a saved quick command into steps for the step runner.
 *
 * A step with no `type` is a command step, so quick commands saved before
 * step types existed run as before. A command step sends Enter unless
 * `enter` is false. Steps saved before `enter` existed follow the quick
 * command's old `inputOnly` setting. A missing delay is 100 ms, as before,
 * and 0 is allowed. A wait step saves its timeout in seconds, 10 when
 * missing, and 0 waits with no limit. A prompt step hides what the user
 * types unless `hidden` is false, and its answer is typed into the terminal
 * at that step (it is not a variable later steps can use).
 */

import type { DataId } from './bookmark-types'

export const maxStepNameLength = 100
export const defaultStepDelay = 100
export const defaultWaitTimeout = 10

interface SavedStep {
  id?: string
  name?: string
  type?: 'command' | 'key' | 'wait' | 'prompt'
  command?: string
  key?: string
  text?: string
  delay?: number | string | null
  timeout?: number | string | null
  repeat?: number
  enter?: boolean
  hidden?: boolean
}

interface QuickCommand {
  id?: DataId
  name?: string
  labels?: readonly string[]
  command?: string
  commands?: readonly (SavedStep | null | undefined)[]
  inputOnly?: boolean
}

export function bookmarkCommandLabel (command: QuickCommand, index: number, label: string) {
  return command.name?.trim() || `${label} ${index + 1}`
}

export function waitTimeoutMs (step: SavedStep) {
  const v = Number(step.timeout)
  return step.timeout === undefined || step.timeout === null || step.timeout === '' || !Number.isFinite(v)
    ? defaultWaitTimeout * 1000
    : Math.max(0, Math.round(v * 1000))
}

export function stepDelay (step: SavedStep) {
  const v = Number(step.delay)
  return step.delay === undefined || step.delay === null || step.delay === '' || !Number.isFinite(v)
    ? defaultStepDelay
    : Math.max(0, Math.floor(v))
}

export function stepSendsEnter (step: SavedStep, qm: QuickCommand = {}) {
  return typeof step.enter === 'boolean' ? step.enter : !qm.inputOnly
}

export function quickCommandSteps (qm: QuickCommand | null | undefined, { isWin = false } = {}) {
  if (!qm) {
    return []
  }
  const list = qm.commands && qm.commands.length
    ? qm.commands
    : (qm.command ? [{ command: qm.command }] : [])
  return list.filter(step => !!step).map(step => {
    if (step.type === 'key') {
      return {
        type: 'key' as const,
        value: step.key || '',
        repeat: step.repeat,
        delay: stepDelay(step)
      }
    }
    if (step.type === 'wait') {
      return {
        type: 'wait' as const,
        value: step.text || '',
        timeout: waitTimeoutMs(step),
        delay: stepDelay(step)
      }
    }
    if (step.type === 'prompt') {
      return {
        type: 'prompt' as const,
        value: step.text || '',
        hidden: step.hidden !== false,
        enter: step.enter !== false,
        delay: stepDelay(step)
      }
    }
    const command = step.command || ''
    return {
      type: 'text' as const,
      value: isWin ? command.replace(/\n/g, '\n\r') : command,
      enter: stepSendsEnter(step, qm),
      delay: stepDelay(step)
    }
  })
}
