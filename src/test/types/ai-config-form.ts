import type { ComponentProps } from 'react'
import type AIConfigForm from '../../client/components/ai/ai-config'
import type AiHistory from '../../client/components/ai/ai-history'
import { addHistoryItem } from '../../client/components/ai/ai-history'

declare const form: ComponentProps<typeof AIConfigForm>
window.store.newAIConfig() satisfies typeof form.initialValues
window.store.aiConfigs[0] satisfies typeof form.initialValues
form.onSubmit({ modelAI: 'local', contextLengthAI: null }, false)
form.onSubmit({ contextLengthAI: 8192 }, true)
// @ts-expect-error The caller must distinguish save from save and apply.
form.onSubmit({ modelAI: 'local' })
// @ts-expect-error A context limit must be numeric or empty.
form.onSubmit({ contextLengthAI: '8192' }, false)

const prompts: ComponentProps<typeof AiHistory> = {
  storageKey: 'prompts',
  onSelect: (description: string) => description.trim()
}
addHistoryItem(prompts.storageKey, 'generate a theme')
addHistoryItem('custom', { name: 'theme' }, 'updated')
// @ts-expect-error A history item must be a prompt or structured data.
addHistoryItem(prompts.storageKey, 42)
