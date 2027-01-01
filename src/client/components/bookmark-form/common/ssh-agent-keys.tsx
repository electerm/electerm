import { useEffect, useState } from 'react'
import { Alert, Button, Divider, Input, Modal, Space } from 'antd'
import { errorText } from '../../../common/error-text'
import type { SshAgentListing } from '../../../types/ipc'

interface Props {
  socket?: string
  onSelect: (fingerprint: string) => void
  onCancel: () => void
}

export default function SshAgentKeys ({ socket, onSelect, onCancel }: Props) {
  const [agent, setAgent] = useState<SshAgentListing>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  // Keep the PIN outside the bookmark form, including on cancellation.
  const [pin, setPin] = useState('')

  async function refresh (action?: 'load' | 'unload') {
    setBusy(true)
    setError('')
    setPin('')
    try {
      if (action) {
        const changed = await window.pre.runGlobalAsync('changeSshProvider', action, action === 'load' ? pin : '')
        if (!changed) return
      }
      setAgent(undefined)
      setAgent(await window.pre.runGlobalAsync('listAgentIdentities', socket))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { refresh() }, [socket])

  return (
    <Modal open title='SSH agent keys' footer={null} onCancel={onCancel}>
      <p>Choose a key to save its SHA256 fingerprint. The agent will sign when you connect.</p>
      {error && <Alert type='error' title={error} showIcon />}
      {agent && !agent.identities.length && <p>No supported keys found in this agent.</p>}
      <div style={{ maxHeight: '35vh', overflowY: 'auto' }}>
        {agent?.identities.map(({ type, comment, fingerprint }) => (
          <Button
            key={fingerprint}
            block
            className='mg1b'
            disabled={busy}
            style={{ height: 'auto', display: 'block', textAlign: 'left', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
            onClick={() => onSelect(fingerprint)}
          >
            <strong>{type}</strong> {comment}
            <div><code>{fingerprint}</code></div>
          </Button>
        ))}
      </div>
      <Button type='link' onClick={() => refresh()} loading={busy}>Refresh keys</Button>
      {agent && (
        <>
          <Divider>PKCS#11 smart card</Divider>
          {agent.canManage
            ? (
              <>
                <p>Enter the card PIN, then choose a trusted provider library such as OpenSC or YKCS11. This changes the shared SSH agent for all apps.</p>
                <Space wrap>
                  <Input
                    value={pin}
                    onChange={e => setPin(e.target.value)}
                    type='password'
                    autoComplete='off'
                    placeholder='Card PIN'
                    aria-label='Card PIN'
                    disabled={busy}
                    onPressEnter={e => {
                      e.preventDefault()
                      if (pin) refresh('load')
                    }}
                  />
                  <Button disabled={busy || !pin} onClick={() => refresh('load')}>Load provider…</Button>
                  <Button disabled={busy} onClick={() => refresh('unload')}>Unload provider…</Button>
                </Space>
              </>
              )
            : <p>Load the card in your SSH agent, then refresh the key list.</p>}
        </>
      )}
    </Modal>
  )
}
