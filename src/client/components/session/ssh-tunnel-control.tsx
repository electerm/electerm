import { useEffect, useRef, useState } from 'react'
import { Button, Form, Modal, Popover, Spin, Tooltip } from 'antd'
import {
  ApiOutlined,
  LoadingOutlined,
  MinusCircleFilled,
  PlusOutlined
} from '@ant-design/icons'
import SshTunnelForm, { defaultInitialValues, type Tunnel } from '../bookmark-form/common/ssh-tunnel-form'
import formatSshTunnel, { sshTunnelStatusText } from '../../common/format-ssh-tunnel'
import { manageSshTunnel, type TunnelRequest } from '../terminal/terminal-apis'
import type { StoreTab } from '../../store/init-state'

interface Props {
  tabId: string
  compact: boolean
  results?: StoreTab['sshTunnelResults']
}

type TunnelResult = NonNullable<StoreTab['sshTunnelResults']>[number]

const e = window.translate

// 'starting'/'stopping' live for a moment only and have no locale key: the
// buttons are disabled meanwhile, a spinner says it without words.
function TunnelStatus ({ status }: Pick<TunnelResult, 'status'>) {
  if (status === 'starting' || status === 'stopping') {
    return <LoadingOutlined />
  }
  return sshTunnelStatusText(status) || null
}

export default function SshTunnelControl ({ tabId, compact, results = [] }: Props) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const mounted = useRef(false)
  const [form] = Form.useForm<Tunnel>()

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function request (options: TunnelRequest) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const sshTunnelResults = await manageSshTunnel(tabId, options)
      if (!mounted.current) return
      window.store.updateTab(tabId, { sshTunnelResults })
      if (options.command === 'add') {
        form.resetFields()
        setAdding(false)
      }
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function onOpenChange (value: boolean) {
    setOpen(value)
    if (value) request({ command: 'list' })
  }

  const title = e('sshTunnel')
  const panel = (
    <div className='ssh-tunnel-panel'>
      {results.map(({ id, sshTunnel, status, error }) => {
        const running = status === 'running'
        const disabled = busy || status === 'starting' || status === 'stopping' || id == null
        return (
          <div className='ssh-tunnel-row' key={id}>
            <div className='ssh-tunnel-desc'>
              {sshTunnel.name && <strong>{sshTunnel.name}<br /></strong>}
              {formatSshTunnel(sshTunnel)}
              <div className='font12'>
                <TunnelStatus status={status} />
              </div>
              {error && <div role='alert' className='color-red'>{error}</div>}
            </div>
            <div className='ssh-tunnel-ops'>
              <Button
                size='small'
                disabled={disabled}
                onClick={disabled ? undefined : () => request({ command: running ? 'stop' : 'start', tunnelId: id })}
              >
                {e(running ? 'stop' : 'start')}
              </Button>
              <Button
                size='small'
                type='text'
                className='ssh-tunnel-remove'
                aria-label={e('close')}
                icon={<MinusCircleFilled />}
                disabled={disabled}
                onClick={disabled ? undefined : () => request({ command: 'remove', tunnelId: id })}
              />
            </div>
          </div>
        )
      })}
      {!results.length && busy && <p><Spin size='small' /></p>}
      {error && <p role='alert' className='color-red'>{error}</p>}
      {adding
        ? (
          <>
            <SshTunnelForm
              formChild={form}
              initialValues={defaultInitialValues}
              onFinish={tunnel => {
                const { sshTunnel } = tunnel
                if (typeof sshTunnel !== 'string') return setError('Invalid SSH tunnel')
                request({ command: 'add', tunnel: { ...tunnel, sshTunnel } })
              }}
              submitLabel={e('start')}
              disabled={busy}
            />
            <Button size='small' disabled={busy} onClick={() => setAdding(false)}>{e('cancel')}</Button>
          </>
          )
        : (
          <Button
            size='small'
            className='ssh-tunnel-add'
            icon={<PlusOutlined />}
            disabled={busy}
            onClick={() => setAdding(true)}
          >
            {e('new')} {e('sshTunnel')}
          </Button>
          )}
    </div>
  )
  const trigger = (
    <Button
      type='text'
      size='small'
      className='sess-icon'
      aria-label={title}
      aria-expanded={open}
      icon={<ApiOutlined />}
      onClick={compact ? () => onOpenChange(true) : undefined}
    />
  )
  return compact
    ? (
      <>
        {trigger}
        <Modal open={open} onCancel={() => setOpen(false)} footer={null} title={title}>
          {panel}
        </Modal>
      </>
      )
    : (
      <Popover title={title} content={panel} trigger='click' placement='bottomRight' open={open} onOpenChange={onOpenChange}>
        <Tooltip title={open ? undefined : title}>{trigger}</Tooltip>
      </Popover>
      )
}
