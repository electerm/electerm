import {
  Form,
  InputNumber,
  Select,
  Checkbox,
  Space,
  Button,
  Input
} from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { formItemLayout } from '../../../common/form-layout'

const FormItem = Form.Item
const FormList = Form.List
const e = window.translate

const stepTypes = [
  { value: 'command', label: 'Command' },
  { value: 'expect', label: 'Expect' }
]

function renderExpectFields (field, password, clearResponse, removeButton) {
  const ResponseInput = password ? Input.Password : Input
  return (
    <>
      <FormItem
        name={[field.name, 'prompt']}
        rules={[{ required: true, pattern: /^[^\p{Cc}]{1,1024}$/u, whitespace: true, message: 'Enter the prompt on one line.' }]}
        noStyle
      >
        <Input aria-label='Prompt' placeholder='Prompt' maxLength={1024} />
      </FormItem>
      <FormItem
        name={[field.name, 'response']}
        rules={[{ required: true, pattern: /^[^\p{Cc}]+$/u, message: 'Enter the response on one line.' }]}
        noStyle
      >
        <ResponseInput
          aria-label='Response'
          placeholder='Response'
          autoComplete='off'
          {...(password && { visibilityToggle: false })}
        />
      </FormItem>
      <FormItem
        name={[field.name, 'password']}
        valuePropName='checked'
        noStyle
      >
        <Checkbox onChange={event => { if (!event.target.checked) clearResponse() }}>
          Password
        </Checkbox>
      </FormItem>
      {removeButton}
    </>
  )
}

export default function renderRunScripts (allowExpect) {
  const rowProps = {
    align: allowExpect ? 'center' : 'baseline',
    wrap: allowExpect,
    className: 'width-100 run-scripts-space',
    style: allowExpect ? { marginBottom: 24 } : undefined
  }

  function renderItem (field, remove, form) {
    const rowPath = ['runScripts', field.name]
    const { type, password } = form?.getFieldValue(rowPath) || {}
    const changeType = value => {
      if (value === 'command') {
        for (const name of ['prompt', 'response', 'password']) {
          form.setFieldValue([...rowPath, name], undefined)
        }
      } else if (typeof password !== 'boolean') {
        form.setFieldValue([...rowPath, 'password'], false)
      }
    }
    const typeSelect = allowExpect && (
      <FormItem
        name={[field.name, 'type']}
        getValueProps={value => ({ value: value === 'expect' ? 'expect' : 'command' })}
        noStyle
      >
        <Select aria-label='Type' prefix='Type' options={stepTypes} onChange={changeType} />
      </FormItem>
    )
    const removeButton = (
      <Button
        icon={<MinusCircleOutlined />}
        onClick={() => remove(field.name)}
        className={allowExpect ? undefined : 'mg24b'}
      />
    )
    if (type === 'expect') {
      const clearResponse = () => form.setFieldValue([...rowPath, 'response'], undefined)
      return (
        <Space {...rowProps} key={field.key}>
          {typeSelect}
          {renderExpectFields(field, password === true, clearResponse, removeButton)}
        </Space>
      )
    }
    return (
      <Space {...rowProps} key={field.key}>
        {typeSelect}
        <FormItem
          label=''
          name={[field.name, 'delay']}
          required
          noStyle
        >
          <InputNumber
            min={1}
            step={1}
            prefix={e('loginScriptDelay')}
            suffix='ms'
            max={65535}
            className='number-input'
            rules={[{ required: true, message: e('loginScriptDelay') + ' required' }]}
          />
        </FormItem>
        <Space.Compact style={allowExpect ? { alignItems: 'center' } : undefined}>
          <FormItem
            label=''
            name={[field.name, 'script']}
            required
            noStyle
          >
            <Input.TextArea
              autoSize={{ minRows: 1 }}
              placeholder={e('loginScript')}
            />
          </FormItem>
          {removeButton}
        </Space.Compact>
      </Space>
    )
  }

  function renderField (field, remove) {
    if (!allowExpect) return renderItem(field, remove)
    return (
      <FormItem
        key={field.key}
        noStyle
        shouldUpdate={(prev, next) => {
          const before = prev.runScripts?.[field.name]
          const after = next.runScripts?.[field.name]
          return before?.type !== after?.type || before?.password !== after?.password
        }}
      >
        {form => renderItem(field, remove, form)}
      </FormItem>
    )
  }

  return [
    <FormItem {...formItemLayout} key='runScripts' label={e('loginScript')}>
      <FormList
        name='runScripts'
      >
        {
          (fields, { add, remove }, { errors }) => {
            return (
              <>
                {
                  fields.map(field => renderField(field, remove))
                }
                <FormItem>
                  <Button
                    type='dashed'
                    onClick={() => add({
                      delay: 500,
                      script: ''
                    })}
                    block
                    icon={<PlusOutlined />}
                  >
                    {e('loginScript')}
                  </Button>
                </FormItem>
              </>
            )
          }
        }
      </FormList>
    </FormItem>
  ]
}
