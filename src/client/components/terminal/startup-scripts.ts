import type { BookmarkFormValues } from '../../types/bookmark-form'
import type { StartupHost } from '../../types/terminal-startup'

type Script = NonNullable<BookmarkFormValues['runScripts']>[number]
type Command = Exclude<Script, { type: 'expect' }>
export type ExpectStep = Extract<Script, { type: 'expect' }> & { row: number, useCurrentPrompt?: boolean }
type PreparedScript = Command | ExpectStep

export type StartupItem =
  | { type: 'startup_directory', command: string, folder: string }
  | { type: 'shell_integration', sendEnter?: boolean }
  | { type: 'wait_for_prompt' }
  | { type: 'delayed_script', script?: string | null, delay: number, isLast: boolean, startupDirectory?: boolean, execute(): void }
  | ExpectStep

// Keep original row numbers for validation warnings, even when blank rows
// are skipped. Copy Expect steps before annotating them on each connection.
export function prepareStartupScripts (runScripts: readonly (Script | null)[] | undefined, isSsh: () => boolean) {
  const scripts: PreparedScript[] = []
  for (const [index, step] of (runScripts || []).entries()) {
    if (step?.type === 'expect') {
      if (isSsh()) scripts.push({ ...step, row: index + 1 })
    } else if (step) {
      scripts.push(step)
    }
  }
  // The default bookmark contains a blank delayed row. Only keep delays
  // that have a command or an Expect step after them.
  const actionable = (step: PreparedScript) => step.type === 'expect' || step.script
  while (scripts.length && !actionable(scripts[scripts.length - 1])) scripts.pop()
  const first = scripts.findIndex(actionable)
  const initial = scripts[first]
  if (initial?.type === 'expect') {
    scripts.splice(0, first)
    initial.useCurrentPrompt = true
  }
  return scripts
}

// The directory, integration and any platform-specific waits already have
// their places. Resolve the addon only when a delayed script actually runs.
export function appendStartupScripts (items: StartupItem[], scripts: readonly PreparedScript[], getAddon: () => StartupHost['attachAddon']) {
  scripts.forEach((script, i) => {
    if (script.type === 'expect') {
      items.push(script)
      return
    }
    items.push({
      type: 'delayed_script',
      script: script.script,
      delay: Number(script.delay || 0),
      // Nothing follows the last one, so waiting for the shell to settle
      // would only add latency.
      isLast: i === scripts.length - 1,
      execute: () => {
        if (script.script) getAddon()?._sendData(script.script + '\r', true)
      }
    })
  })
}
