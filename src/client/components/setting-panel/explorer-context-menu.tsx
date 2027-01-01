import { useEffect, useState } from 'react'
import { Button, Space } from 'antd'
import { ArrowRightOutlined, CheckOutlined } from '@ant-design/icons'
import message from '../common/message'
import { errorText } from '../../common/error-text.ts'

const e = window.translate

type MenuRequest = typeof window.pre.runGlobalAsync<'explorerContextMenu'>
type MenuAction = Parameters<MenuRequest>[1]
type MenuStatus = Awaited<ReturnType<MenuRequest>> | { failed: true, detail: string }

export default function ExplorerContextMenu () {
  const [status, setStatus] = useState<MenuStatus>(null)
  const [pending, setPending] = useState<MenuAction | ''>('')
  const label = <>Electerm <ArrowRightOutlined aria-hidden='true' /> {e('context')}</>

  async function run (action: MenuAction) {
    setPending(action)
    try {
      setStatus(await window.pre.runGlobalAsync('explorerContextMenu', action))
    } catch (err) {
      console.error('Explorer context menu:', err)
      message.error(<>{label} · {e('error')}</>)
      setStatus({ failed: true, detail: errorText(err) })
    } finally {
      setPending('')
    }
  }

  useEffect(() => {
    run('status')
  }, [])

  if (!status) return null
  if ('failed' in status) {
    return <Button title={status.detail} loading={!!pending} onClick={() => run('status')}>{label} · {e('retry')}</Button>
  }
  return (
    <Space wrap>
      <Button
        type='primary'
        icon={status.installed && <CheckOutlined />}
        disabled={status.installed || pending === 'uninstall'}
        loading={pending === 'install'}
        onClick={() => run('install')}
      >
        {!status.installed && e('install')} {label}
      </Button>
      {status.present && (
        <Button
          danger
          disabled={pending === 'install'}
          loading={pending === 'uninstall'}
          onClick={() => run('uninstall')}
        >
          {e('uninstall')}
        </Button>
      )}
    </Space>
  )
}
