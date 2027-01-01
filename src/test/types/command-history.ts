import { quickCommandSteps } from '../../client/common/quick-command-steps'
import { runSteps } from '../../client/components/terminal/automation/step-runner'
import TriggerEngine from '../../client/components/terminal/automation/trigger-engine'
import { triggerPresets, buildTriggerFromPreset } from '../../client/components/terminal/automation/trigger-presets'
import type { TerminalSnapshot } from '../../client/types/tab-move'

const { store } = window
store.addCmdHistory('pwd')
store.addCmdHistory('ls', 'aiCmdHistory')
store.runCmdFromHistory(store.terminalCommandHistory[0].cmd)
store.onSelectBatchInputSelectedTabId(store.activeTabId)
store.runBatchInput('ls', store.batchInputSelectedTabIds) satisfies boolean
store.runCommandInTerminal(store.batchInputs[0])
// @ts-expect-error Tab IDs are strings.
store.runBatchInput('ls', [17])
// @ts-expect-error Manate preserves the command parameter.
store.addCmdHistory(false)
// @ts-expect-error Selections require a tab ID.
store.onSelectBatchInputSelectedTabId()

const preset = buildTriggerFromPreset(triggerPresets[0], () => 'one')
const engine = new TriggerEngine({ send: text => text.trim() })
engine.setTriggers([preset, ...store.getEffectiveTriggers(store.tabs[0])])
const state: TerminalSnapshot['triggers'] = engine.getMoveState()
engine.resumeMove(state)
engine.resetOnce(3)
const steps = quickCommandSteps(store.quickCommands[0])
runSteps(steps, {
  send: text => store.runCommandInTerminal(text),
  onStep (index, step) {
    if (step.type === 'wait') step.timeout.toFixed()
    // @ts-expect-error Only a wait step has a timeout.
    if (step.type === 'prompt') step.timeout.toFixed()
  }
})
