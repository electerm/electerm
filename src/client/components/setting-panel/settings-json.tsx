import { useRef, useState, type ChangeEvent } from 'react'
import { Input } from 'antd'
import { applySettingsPatch, parseSettingsPatch } from './settings-patch'
import type { defaultValidationMessages } from './page-settings'
import type { ClientStore } from '../../types/platform'
import type { SettingKey, SettingsFields, SettingsValues } from '../../types/settings-page'

interface Props {
  values: SettingsValues
  fields: SettingsFields
  store: ClientStore
  validationMessages: typeof defaultValidationMessages
}

export default function SettingsJson ({ values, fields, store, validationMessages }: Props) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const baseline = useRef(values)
  const pending = useRef(new Set<SettingsValues>())
  const revision = useRef(0)

  function change (event: ChangeEvent<globalThis.HTMLTextAreaElement>) {
    const text = event.target.value
    if (draft === null) baseline.current = values
    setDraft(text)
    setError('')
    const version = ++revision.current
    function failed (err: unknown) {
      if (revision.current === version) setError(err instanceof Error ? err.message : String(err))
    }
    try {
      // Re-entering the saved value while a different value is being checked
      // is also an edit. Submit it now so it can supersede the pending write.
      const previous = { ...baseline.current }
      for (const patch of pending.current) {
        for (const key of Object.keys(patch) as SettingKey[]) delete previous[key]
      }
      const { patch, checkTheme } = parseSettingsPatch(text, previous, fields, validationMessages)
      const check = applySettingsPatch(store, patch, committed => {
        baseline.current = { ...baseline.current, ...committed }
      }, checkTheme)
      if (check) {
        pending.current.add(patch)
        check.catch(failed).finally(() => pending.current.delete(patch))
      }
    } catch (err) {
      failed(err)
    }
  }

  return (
    <div className='settings-json'>
      <Input.TextArea
        aria-label='JSON'
        aria-invalid={!!error}
        aria-describedby={error ? 'settings-json-error' : undefined}
        status={error ? 'error' : undefined}
        spellCheck={false}
        value={draft ?? JSON.stringify(values, null, 2)}
        onChange={change}
      />
      {error && <div id='settings-json-error' className='settings-error' role='alert'>{error}</div>}
    </div>
  )
}
