import type { FieldsProps } from './profile-tabs'
import {
  Form,
  Input
} from 'antd'
import { AgentIdentityField } from '../bookmark-form/common/ssh-agent'
import renderAuth from '../bookmark-form/common/render-auth-ssh'
import { formItemLayout } from '../../common/form-layout'

const FormItem = Form.Item
const e = window.translate

export default function ProfileFormSsh (props: FieldsProps) {
  const { form } = props
  return (
    <>
      <FormItem
        {...formItemLayout}
        label={e('username')}
        hasFeedback
        name='username'
        rules={[{
          max: 128, message: '128 chars max'
        }]}
      >
        <Input />
      </FormItem>
      {renderAuth({ store: window.store, form, authType: 'password' })}
      {renderAuth({ store: window.store, form })}
      <AgentIdentityField defaults={undefined} />
    </>
  )
}
