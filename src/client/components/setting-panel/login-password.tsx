import { useRef, useState } from 'react'
import { Button, Space } from 'antd'
import Password from '../common/password'
import message from '../common/message'
import { errorText } from '../../common/error-text.ts'

const e = window.translate

// This host credential has no readable config value. Commit a complete
// password on Enter or blur, and clear an existing password explicitly.
export default function LoginPassword ({ id }: { id: string }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  async function save (password: string) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    try {
      if (await window.pre.runGlobalAsync('setPassword', password)) {
        window.pre.requireAuth = !!password
        setValue('')
        message.success(e('saved'))
      }
    } catch (err) {
      message.error(errorText(err))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <Space.Compact className='width-100'>
      <Password
        id={id} value={value} autoComplete='new-password' disabled={busy}
        placeholder={window.pre.requireAuth ? '********' : e('notSet')}
        onChange={event => setValue(event.target.value)}
        onPressEnter={() => value && save(value)}
        onBlur={() => value && save(value)}
      />
      {window.pre.requireAuth && <Button disabled={busy || !!value} onClick={() => save('')}>{e('clear')}</Button>}
    </Space.Compact>
  )
}
