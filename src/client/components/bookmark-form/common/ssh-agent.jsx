import React from 'react'
import { Form, Input, Space } from 'antd'
import SwitchLabel from '../../common/switch'
import HelpIcon from '../../common/help-icon'
import { formItemLayout } from '../../../common/form-layout'

const FormItem = Form.Item
const e = window.translate

export function AgentIdentityField () {
  return (
    <FormItem {...formItemLayout} name='agentIdentity' label='SSH agent identity'>
      <Input placeholder='OpenSSH public key or SHA256 fingerprint (optional)' />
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
