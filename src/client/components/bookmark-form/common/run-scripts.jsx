import {
  Form,
  InputNumber,
  Space,
  Button,
  Input
} from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { formItemLayout } from '../../../common/form-layout'
import { useSettingsLocale } from '../../setting-panel/settings-antd-locale'

const FormItem = Form.Item
const FormList = Form.List
const e = window.translate

export default function RunScripts ({ allowPasswordResponse }) {
  const { optional, defaultValidateMessages } = useSettingsLocale(
    window.store?.config.language || window.initLanguage
  ).Form
  const passwordLabel = window.getLang()?.loginScriptPassword
    ? e('loginScriptPassword')
    : e('password')

  function renderItem (field, remove) {
    return (
      <Space
        align='baseline'
        wrap={allowPasswordResponse}
        className='width-100 run-scripts-space'
        key={field.key}
      >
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
        <Space.Compact>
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
          <Button
            icon={<MinusCircleOutlined />}
            onClick={() => remove(field.name)}
            className='mg24b'
          />
        </Space.Compact>
        {allowPasswordResponse && (
          <FormItem
            name={[field.name, 'password']}
            rules={[{ pattern: /^[^\p{Cc}]*$/u, message: defaultValidateMessages.default }]}
            messageVariables={{ label: passwordLabel }}
            noStyle
          >
            <Input.Password
              aria-label={`${passwordLabel} ${optional}`}
              autoComplete='off'
              visibilityToggle={false}
              prefix={passwordLabel}
              placeholder={optional}
              className='run-scripts-password-input'
            />
          </FormItem>
        )}
      </Space>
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
                  fields.map(field => renderItem(field, remove))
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
