import {
  Form,
  Input,
  Switch
} from 'antd'
import renderAuth from '../bookmark-form/common/render-auth-ssh'
import { formItemLayout } from '../../common/form-layout'

const FormItem = Form.Item
const e = window.translate

export default function ProfileFormSsh (props) {
  const { form } = props
  const agentOnly = Form.useWatch('agentOnly', form)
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
      <FormItem {...formItemLayout} name='agentOnly' label='SSH agent only' valuePropName='checked'>
        <Switch />
      </FormItem>
      {agentOnly
        ? renderAuth({ store: window.store, form, authType: 'agent' })
        : (
          <>
            {renderAuth({ store: window.store, form, authType: 'password' })}
            {renderAuth({ store: window.store, form })}
          </>
          )}
    </>
  )
}
