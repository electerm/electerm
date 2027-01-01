import { getBatchTerminals, isTerminalMoving } from '../../client/store/quick-command.ts'
import { normalizeImportIds } from '../../client/common/validate-import-ids'
import type { StepResult } from '../../client/components/terminal/automation/step-runner'

const { store } = window
const id = 'show-users'
store.addQuickCommand({
  id,
  shortcut: 'ctrl+u',
  commands: [
    { command: 'users', delay: 0 },
    { type: 'wait', text: 'Name', timeout: '5' },
    { type: 'prompt', text: 'Name', hidden: false },
    { type: 'key', key: 'Enter', repeat: 2 }
  ]
})
store.editQuickCommand(id, { clickCount: 2, labels: ['admin'] })
store.delQuickCommand({ id })
store.runQuickCommand('pwd', true, store.activeTabId) satisfies false | undefined
store.runQuickCommandItem(store.currentQuickCommands[0].id) satisfies Promise<StepResult[]> | undefined
store.runQuickCommandItem(id, store.batchInputSelectedTabIds)?.then(results => {
  for (const result of results) {
    if (result.status === 'error') {
      store.onError(result.error)
    } else {
      // @ts-expect-error The other statuses carry no error.
      store.onError(result.error)
    }
  }
})
const term = getBatchTerminals(new Set([store.activeTabId]))?.get(store.activeTabId)
isTerminalMoving(store.activeTabId, term) satisfies boolean
term?.batchInput('pwd')
term?.runQuickCommand('pwd')
store.startQuickCommandRecording()
store.recordQuickCommandInput(store.activeTabId, 'pwd')
store.stopQuickCommandRecording(false)
store.stopQuickCommand()
const prompt = store.qmPrompts[0]
store.setQmPromptShared(prompt.id, false)
store.answerQmPrompt(prompt.id, null)

// @ts-expect-error Global commands need IDs even when bookmark commands omit them.
store.addQuickCommand({ command: 'pwd' })
// @ts-expect-error Step names must be supported by the runner.
store.editQuickCommand(id, { commands: [{ type: 'sleep' }] })
// @ts-expect-error The picker passes a list of tab IDs.
store.runQuickCommandItem(id, [1])
// @ts-expect-error Input from the terminal is text.
store.recordQuickCommandInput(store.activeTabId, 123)
// @ts-expect-error Cancel a prompt with null.
store.answerQmPrompt(prompt.id, false)
// @ts-expect-error Only the store can resolve a prompt.
prompt.resolve('input')

const [imported] = normalizeImportIds([{ id: 42, command: 'ls' }], 'quickCommands')
store.addQuickCommand(imported)
store.editQuickCommand(42, { name: 'Files' })
store.editQuickCommandItem(42)
store.openQmRunInTabs(42)
store.runQuickCommandItem(store.qmRunInTabsId)
store.delQuickCommand(imported)
// @ts-expect-error Persisted command IDs can also be numeric.
store.quickCommands[0].id.trim()
