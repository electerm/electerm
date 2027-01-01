/**
 * web form
 */

import {
  Input,
  Form,
  Button
} from 'antd'
import { formItemLayout, tailFormItemLayout } from '../../common/form-layout'
import type { Credentials } from '@novnc/novnc'
import Password from '../common/password'

const FormItem = Form.Item
const e = window.translate

interface Props {
  types: readonly string[]
  handleFinish(credentials: Credentials): void
}

export default function VncForm (props: Props) {
  const [form] = Form.useForm<Credentials>()

  const initialValues = props.types.reduce<Credentials>((acc, cur) => {
    acc[cur] = ''
    return acc
  }, {})
  function renderCommon () {
    const {
      types
    } = props
    return types.map((type, index) => {
      const Elem = type === 'password' ? Password : Input
      return (
        <FormItem
          {...formItemLayout}
          label={e(type)}
          name={type}
          key={type}
        >
          <Elem autoFocus={index === 0} />
        </FormItem>
      )
    })
  }

  return (
    <Form
      form={form}
      onFinish={props.handleFinish}
      initialValues={initialValues}
      name='vnc-form'
    >
      <div className='pd3t pd1b'>
        {renderCommon()}
        <FormItem
          {...tailFormItemLayout}
        >
          <Button
            type='primary'
            htmlType='submit'
          >
            {e('submit')}
          </Button>
        </FormItem>
      </div>
    </Form>
  )
}
