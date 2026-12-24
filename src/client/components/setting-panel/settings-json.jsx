import { useEffect, useRef, useState } from 'react'
import { Input } from 'antd'
import { applySettingsPatch, parseSettingsPatch } from './settings-patch'

export default function SettingsJson ({ values, fields, store, validationMessages }) {
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const baseline = useRef(values)
  const pending = useRef(new Set())
  const revision = useRef(0)
  useEffect(() => () => { revision.current++ }, [])

  async function change (event) {
    const text = event.target.value
    if (draft === null) baseline.current = values
    setDraft(text)
    setError('')
    const version = ++revision.current
    function failed (err) {
      if (revision.current === version) setError(err.message)
    }
    try {
      const next = JSON.parse(text)
      // A pasted scheme ID needs the same choices as the dropdown. Leave
      // unrelated JSON edits synchronous and ignore superseded drafts.
      if (fields.theme && typeof next?.theme === 'string' &&
          next.theme.startsWith('iterm#') && next.theme !== baseline.current.theme) {
        await store.fetchItermThemes()
        if (revision.current !== version) return
      }
      // Re-entering the saved value while a different value is being checked
      // is also an edit. Submit it now so it can supersede the pending write.
      const previous = { ...baseline.current }
      for (const patch of pending.current) {
        for (const key of Object.keys(patch)) delete previous[key]
      }
      const patch = parseSettingsPatch(next, previous, fields, validationMessages)
      const check = applySettingsPatch(store, patch, committed => {
        baseline.current = { ...baseline.current, ...committed }
      })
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
