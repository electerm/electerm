import type { ComponentProps } from 'react'
import type { CommandStep, QuickCommand } from '../../client/store/init-state'
import type QuickCommandFormIndex from '../../client/components/quick-commands/quick-commands-form'
import QuickCommandForm from '../../client/components/quick-commands/quick-commands-form-elem'
import QuickCommandCreateModal from '../../client/components/quick-commands/quick-command-create-modal'
import { newStep } from '../../client/components/quick-commands/quick-commands-list-form'
import QuickCommandAiEditor, { buildPrompt, normalizeQuickCommand } from '../../client/components/quick-commands/quick-command-ai-editor'
import templates from '../../client/components/quick-commands/templates'

const { store } = window
declare const onClose: () => void
const commands = [newStep(), newStep('key'), newStep('prompt'), newStep('wait')] satisfies CommandStep[]
commands[0].id satisfies string
// @ts-expect-error A form row must be a supported step type.
newStep('sleep')

QuickCommandCreateModal({ store, command: 'pwd', onClose })
QuickCommandCreateModal({ store, commands, isRecorded: true, labels: ['recorded'], onClose })
// @ts-expect-error Creation needs a command or a list of steps.
QuickCommandCreateModal({ store, onClose })
// @ts-expect-error Steps are records, not the raw strings accepted by the AI parser.
QuickCommandCreateModal({ store, commands: ['pwd'], onClose })

const legacy = { id: 17, command: 'pwd', inputOnly: true }
const settings: ComponentProps<typeof QuickCommandFormIndex> = {
  store, formData: legacy, quickCommandTags: store.quickCommandTags, saveContainer: null
}
QuickCommandForm({
  formData: settings.formData,
  requireCommand: true,
  onSave: update => store.editQuickCommand(legacy.id, update)
})
QuickCommandForm({ formData: {}, onSave: onClose })
// @ts-expect-error Bookmark edits can lack an ID.
QuickCommandForm({ formData: {}, onSave: store.addQuickCommand })
// @ts-expect-error Command steps retain the boolean Enter setting.
QuickCommandForm({ formData: { commands: [{ enter: 'yes' }] }, onSave: onClose })

templates[0] satisfies 'clipboard' | 'date' | 'time'
buildPrompt('List files') satisfies string
declare const response: unknown
const parsed = normalizeQuickCommand(response)
if (parsed) {
  parsed satisfies QuickCommand
  parsed.commands[0].command satisfies string
  parsed.commands[0].delay satisfies number
  parsed.labels satisfies string[]
}
QuickCommandAiEditor({ onChange: data => store.editQuickCommand(legacy.id, data) })
// @ts-expect-error The parser can reject a response.
parsed.commands[0].command.trim()
// @ts-expect-error Generated commands are structured data.
QuickCommandAiEditor({ onChange: (command: string) => store.runQuickCommand(command) })
