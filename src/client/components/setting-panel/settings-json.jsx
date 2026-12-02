import { useRef, useState } from 'react'
import { Input } from 'antd'
import { applySettingsPatch, parseSettingsPatch } from './settings-patch'

const e = window.translate

export default function SettingsJson ({ values, fields, store }) {
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const baseline = useRef(values)
  const pending = useRef(null)
  const revision = useRef(0)

  function change (event) {
    const text = event.target.value
    if (draft === null) baseline.current = values
    setDraft(text)
    setError('')
    const version = ++revision.current
    function apply () {
      if (revision.current !== version) return
      const patch = parseSettingsPatch(text, baseline.current, fields)
      const result = applySettingsPatch(store, patch)
      const advance = () => { baseline.current = { ...baseline.current, ...patch } }
      if (result) return result.then(advance)
      advance()
    }
    function failed (err) {
      if (revision.current === version) setError(err.message)
    }
    try {
      const result = pending.current ? pending.current.then(apply) : apply()
      if (result) {
        const settled = result.catch(failed)
        pending.current = settled
        settled.then(() => {
          if (pending.current === settled) pending.current = null
        })
      }
    } catch (err) {
      failed(err)
    }
  }

  return (
    <div className='settings-json'>
      <p>{e('Valid edits apply immediately. Omitted settings keep their current values.')}</p>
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
