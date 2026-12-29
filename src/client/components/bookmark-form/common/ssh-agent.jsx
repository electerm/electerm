import React, { useState } from 'react'
import SshAgentKeys from './ssh-agent-keys'
import { Button, Form, Input, Space } from 'antd'
import SwitchLabel from '../../common/switch'
import HelpIcon from '../../common/help-icon'
import { formItemLayout } from '../../../common/form-layout'

const FormItem = Form.Item
const e = window.translate

function AgentIdentityInput ({ onChange, defaults, ...props }) {
  const [open, setOpen] = useState(false)
  const form = Form.useFormInstance()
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
            onChange(id)
            setOpen(false)
          }}
        />
      )}
    </Space.Compact>
  )
}

export function AgentIdentityField ({ defaults }) {
  return (
    <FormItem {...formItemLayout} name='agentIdentity' label='SSH agent identity'>
      <AgentIdentityInput defaults={defaults} />
    </FormItem>
  )
}

export default function SshAgent ({ useProfile }) {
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
