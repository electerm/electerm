import { useEffect, useState } from 'react'
import { Button, Space } from 'antd'
import { ArrowRightOutlined, CheckOutlined } from '@ant-design/icons'
import message from '../common/message'

const e = window.translate

export default function ExplorerContextMenu () {
  const [status, setStatus] = useState(null)
  const [pending, setPending] = useState('')
  const label = <>Electerm <ArrowRightOutlined aria-hidden='true' /> {e('context')}</>

  async function run (action) {
    setPending(action)
    try {
      setStatus(await window.pre.runGlobalAsync('explorerContextMenu', action))
    } catch (err) {
      console.error('Explorer context menu:', err)
      message.error(<>{label} · {e('error')}</>)
      setStatus({ failed: true, detail: err.message || String(err) })
    } finally {
      setPending('')
    }
  }

  useEffect(() => {
    run('status')
  }, [])

  if (!status) return null
  if (status.failed) {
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
