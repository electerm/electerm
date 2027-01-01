/**
 * default text editor for remote file
 */

import { useEffect } from 'react'
import { Form, Button } from 'antd'
import SimpleEditor from './simple-editor'
import EditWithCustomEditor from './edit-with-custom-editor'

const FormItem = Form.Item
const e = window.translate

interface Values {
  text: string
}

interface Props extends Values {
  path: string
  loading?: boolean
  submit(values: Values): void
  cancel(): void
  editWith(): void
  editWithCustom(command: string): void
}

export default function TextEditorForm (props: Props) {
  const [form] = Form.useForm<Values>()

  useEffect(() => {
    form.resetFields()
  }, [props.text])

  function submit () {
    form.submit()
  }

  async function handleSubmit (res: Values) {
    props.submit(res)
  }

  function reset () {
    form.resetFields()
  }

  const {
    text,
    loading
  } = props
  const popsEdit = {
    type: 'primary' as const,
    className: 'mg1r mg1b',
    disabled: loading,
    onClick: props.editWith
  }
  const popsCancel = {
    type: 'dashed' as const,
    onClick: props.cancel,
    disabled: loading,
    className: 'mg2r mg1b'
  }
  return (
    <Form
      onFinish={handleSubmit}
      form={form}
      name='text-edit-form'
      className='file-edit-form'
      layout='vertical'
      initialValues={{ text }}
    >
      <FormItem name='text' noStyle>
        <SimpleEditor path={props.path} />
      </FormItem>
      <div className='file-edit-actions pd1t pd2b'>
        <Button
          type='primary'
          className='mg1r mg1b'
          disabled={loading}
          onClick={submit}
        >{e('save')}
        </Button>
        <Button
          type='dashed'
          className='mg1r mg1b'
          disabled={loading}
          onClick={reset}
        >{e('reset')}
        </Button>
        <Button
          {...popsCancel}
        >{e('cancel')}
        </Button>
      </div>
      <div className='file-edit-actions pd1t pd2b'>
        <Button
          {...popsEdit}
        >
          {e('editWithSystemEditor')}
        </Button>
        <EditWithCustomEditor
          loading={loading}
          editWithCustom={props.editWithCustom}
        />
      </div>
    </Form>
  )
}
