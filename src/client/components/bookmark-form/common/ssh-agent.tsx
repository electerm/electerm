import { useState, type ChangeEvent } from 'react'
import SshAgentKeys from './ssh-agent-keys'
import { Button, Form, Input, Space, type InputProps } from 'antd'
import SwitchLabel from '../../common/switch'
import HelpIcon from '../../common/help-icon'
import { formItemLayout } from '../../../common/form-layout'
import type { BookmarkFormValues } from '../../../types/bookmark-form'

const FormItem = Form.Item
const e = window.translate

type AgentSettings = Pick<BookmarkFormValues, 'useSshAgent' | 'sshAgent'>

interface IdentityProps {
  defaults?: AgentSettings
}

interface IdentityInputProps extends IdentityProps, Omit<InputProps, 'onChange'> {
  // Form.Item handles both a typed input event and a fingerprint from the picker.
  onChange?: (value: ChangeEvent<globalThis.HTMLInputElement> | string) => void
}

function AgentIdentityInput ({ onChange, defaults, ...props }: IdentityInputProps) {
  const [open, setOpen] = useState(false)
  const form = Form.useFormInstance<AgentSettings>()
  const enabled = Form.useWatch('useSshAgent', { form, preserve: true }) ?? defaults?.useSshAgent
  const socket = Form.useWatch('sshAgent', { form, preserve: true }) ?? defaults?.sshAgent
  return (
    <Space.Compact block>
      <Input {...props} onChange={onChange} placeholder='OpenSSH public key or SHA256 fingerprint (optional)' />
      {!window.et.isWebApp && (
        <Button disabled={enabled === false} onClick={() => setOpen(true)}>Keys / PKCS#11</Button>
      )}
      {open && (
        <SshAgentKeys
          socket={socket}
          onCancel={() => setOpen(false)}
          onSelect={id => {
            onChange?.(id)
            setOpen(false)
          }}
        />
      )}
    </Space.Compact>
  )
}

export function AgentIdentityField ({ defaults }: IdentityProps) {
  return (
    <FormItem {...formItemLayout} name='agentIdentity' label='SSH agent identity'>
      <AgentIdentityInput defaults={defaults} />
    </FormItem>
  )
}

export default function SshAgent ({ useProfile }: { useProfile: boolean }) {
  return (
    <>
      <FormItem
        {...formItemLayout}
        label={e('useSshAgent')}
      >
        <Space align='center'>
          <FormItem
            name='useSshAgent'
            valuePropName='checked'
            noStyle
          >
            <SwitchLabel />
          </FormItem>
          <FormItem
            name='sshAgent'
            noStyle
          >
            <Input placeholder={e('SSH Agent Path')} />
          </FormItem>
          <HelpIcon link='https://github.com/electerm/electerm/wiki/ssh-agent' />
        </Space>
      </FormItem>
      {!useProfile && <AgentIdentityField />}
      <FormItem
        {...formItemLayout}
        label={e('agentForward')}
        name='agentForward'
        valuePropName='checked'
      >
        <SwitchLabel />
      </FormItem>
    </>
  )
}
