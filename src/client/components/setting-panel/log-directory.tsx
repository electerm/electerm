import { useRef, useState } from 'react'
import { Button, Input, Space } from 'antd'
import type { ClientStore, StoreConfig } from '../../types/platform'
import ShowItem from '../common/show-item'
import { chooseSaveDirectory } from '../../common/choose-save-folder'
import { errorText } from '../../common/error-text.ts'
import createDefaultSessionLogPath from '../../common/default-log-path'
import { applySettingsPatch } from './settings-patch'

const e = window.translate

interface LogDirectoryProps {
  id: string
  value: StoreConfig['sessionLogPath']
  store: ClientStore
}

export default function LogDirectory ({ id, value, store }: LogDirectoryProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const revision = useRef(0)
  const path = value || createDefaultSessionLogPath()
  async function change (next: string) {
    const version = ++revision.current
    setDraft(next)
    setError('')
    try {
      await applySettingsPatch(store, { sessionLogPath: next })
      if (revision.current === version) setDraft(null)
    } catch (err) {
      if (revision.current === version) setError(errorText(err))
    }
  }
  async function choose () {
    const directory = await chooseSaveDirectory()
    if (directory) change(directory)
  }
  return (
    <>
      <Input
        id={id} value={draft ?? value} placeholder={path} status={error ? 'error' : undefined}
        onChange={event => change(event.target.value)}
      />
      {error && <div className='settings-error' role='alert'>{error}</div>}
      <Space wrap className='mg1t'>
        <Button size='small' onClick={choose}>{e('chooseFolder')}</Button>
        <Button size='small' onClick={() => change('')}>{e('reset')}</Button>
        <ShowItem to={path} aria-label={e('open')} />
      </Space>
    </>
  )
}
