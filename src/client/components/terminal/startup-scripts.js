// Keep original row numbers for validation warnings, even when blank rows
// are skipped. Copy Expect steps before annotating them on each connection.
export function prepareStartupScripts (runScripts, isSsh) {
  const scripts = []
  for (const [index, step] of (runScripts || []).entries()) {
    if (step?.type === 'expect') {
      if (isSsh()) scripts.push({ ...step, row: index + 1 })
    } else if (step) {
      scripts.push(step)
    }
  }
  // The default bookmark contains a blank delayed row. Only keep delays
  // that have a command or an Expect step after them.
  const actionable = step => step.type === 'expect' || step.script
  scripts.length = scripts.findLastIndex(actionable) + 1
  const first = scripts.findIndex(actionable)
  if (scripts[first]?.type === 'expect') {
    scripts.splice(0, first)
    scripts[0].useCurrentPrompt = true
  }
  return scripts
}

// The directory, integration and any platform-specific waits already have
// their places. Resolve the addon only when a delayed script actually runs.
export function appendStartupScripts (items, scripts, getAddon) {
  scripts.forEach((script, i) => {
    if (script.type === 'expect') {
      items.push(script)
      return
    }
    items.push({
      type: 'delayed_script',
      script: script.script,
      delay: script.delay || 0,
      // Nothing follows the last one, so waiting for the shell to settle
      // would only add latency.
      isLast: i === scripts.length - 1,
      execute: () => {
        if (script.script) getAddon()?._sendData(script.script + '\r', true)
      }
    })
  })
}
