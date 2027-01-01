import {
  Form,
  InputNumber,
  Select,
  Space,
  Button,
  Input,
  type FormInstance,
  type SpaceProps
} from 'antd'
import type { FormListFieldData, FormListOperation } from 'antd/es/form'
import type { ReactNode } from 'react'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { formItemLayout } from '../../../common/form-layout.ts'
import type { BookmarkFormValues } from '../../../types/bookmark-form'

const FormItem = Form.Item
const FormList = Form.List
const e = window.translate

type ScriptForm = Pick<BookmarkFormValues, 'runScripts'>
type Script = NonNullable<ScriptForm['runScripts']>[number]
type StepType = NonNullable<Script['type']>
type Remove = FormListOperation['remove']

const stepTypes: { value: StepType, label: string }[] = [
  { value: 'command', label: 'Command' },
  { value: 'expect', label: 'Expect' }
]

function renderExpectFields (field: FormListFieldData, removeButton: ReactNode) {
  return (
    <>
      <FormItem<Script[]>
        name={[field.name, 'prompt']}
        rules={[{ required: true, pattern: /^[^\p{Cc}]{1,1024}$/u, whitespace: true, message: 'Enter the prompt on one line.' }]}
        noStyle
      >
        <Input aria-label='Prompt' placeholder='Text to match' maxLength={1024} />
      </FormItem>
      <FormItem<Script[]>
        name={[field.name, 'response']}
        rules={[{ required: true, pattern: /^[^\p{Cc}]+$/u, message: 'Enter the response on one line.' }]}
        noStyle
      >
        <Input
          aria-label='Response'
          placeholder='Response'
          autoComplete='off'
        />
      </FormItem>
      {removeButton}
    </>
  )
}

export default function renderRunScripts (allowExpect: boolean) {
  const rowProps: SpaceProps = {
    align: allowExpect ? 'center' : 'baseline',
    wrap: allowExpect,
    className: 'width-100 run-scripts-space',
    style: allowExpect ? { marginBottom: 24 } : undefined
  }

  function renderItem (field: FormListFieldData, remove: Remove, form?: FormInstance<ScriptForm>) {
    const rowPath: ['runScripts', number] = ['runScripts', field.name]
    const row: Script | undefined = form?.getFieldValue(rowPath)
    const changeType = (value: StepType) => {
      if (value === 'command') {
        form?.setFieldValue([...rowPath, 'prompt'], undefined)
        form?.setFieldValue([...rowPath, 'response'], undefined)
      }
    }
    const typeSelect = allowExpect && (
      <FormItem<Script[]>
        name={[field.name, 'type']}
        getValueProps={(value: Script['type']) => ({ value: value === 'expect' ? 'expect' : 'command' })}
        noStyle
      >
        <Select<StepType> aria-label='Type' prefix='Type' options={stepTypes} onChange={changeType} />
      </FormItem>
    )
    const removeButton = (
      <Button
        icon={<MinusCircleOutlined />}
        onClick={() => remove(field.name)}
        className={allowExpect ? undefined : 'mg24b'}
      />
    )
    if (row?.type === 'expect') {
      return (
        <Space {...rowProps} key={field.key}>
          {typeSelect}
          {renderExpectFields(field, removeButton)}
        </Space>
      )
    }
    return (
      <Space {...rowProps} key={field.key}>
        {typeSelect}
        <FormItem<Script[]>
          label=''
          name={[field.name, 'delay']}
          required
          noStyle
        >
          <InputNumber<number | string>
            min={1}
            step={1}
            prefix={e('loginScriptDelay')}
            suffix='ms'
            max={65535}
            className='number-input'
          />
        </FormItem>
        <Space.Compact style={allowExpect ? { alignItems: 'center' } : undefined}>
          <FormItem<Script[]>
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

  function renderField (field: FormListFieldData, remove: Remove) {
    if (!allowExpect) return renderItem(field, remove)
    return (
      <FormItem<ScriptForm>
        key={field.key}
        noStyle
        shouldUpdate={(prev, next) => prev.runScripts?.[field.name]?.type !== next.runScripts?.[field.name]?.type}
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
          (fields, { add, remove }) => {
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
                    } satisfies Script)}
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
