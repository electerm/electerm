/**
 * default text editor for remote file
 */

import { useEffect } from 'react'
import { Form, Button } from 'antd'
import SimpleEditor from './simple-editor'
import EditWithCustomEditor from './edit-with-custom-editor'

const FormItem = Form.Item
const e = window.translate

export default function TextEditorForm (props) {
  const [form] = Form.useForm()

  useEffect(() => {
    form.resetFields()
  }, [props.text])

  const { text, loading } = props
  return (
    <Form
      onFinish={values => props.submit(values)}
      form={form}
      name='text-edit-form'
      className='file-edit-form'
      layout='vertical'
      initialValues={{ text }}
    >
      <FormItem name='text' noStyle>
        <SimpleEditor path={props.path} />
      </FormItem>
      <div className='file-edit-actions'>
        <div className='file-edit-tools'>
          <Button disabled={loading} onClick={() => props.editWith()}>{e('editWithSystemEditor')}</Button>
          <EditWithCustomEditor loading={loading} editWithCustom={props.editWithCustom} />
        </div>
        <div className='file-edit-controls'>
          <Button type='text' disabled={loading} onClick={() => form.resetFields()}>{e('reset')}</Button>
          <Button disabled={loading} onClick={() => props.cancel()}>{e('cancel')}</Button>
          <Button type='primary' disabled={loading} onClick={() => form.submit()}>{e('save')}</Button>
        </div>
      </div>
    </Form>
  )
}
