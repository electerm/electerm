import { Button, Form, Input, Select } from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { keywordColors } from '../../common/setting-options'
import { settingsText } from './settings-messages'

const e = window.translate

function checkPattern (value) {
  try {
    RegExp(value || '', 'gi')
    return true
  } catch {
    return false
  }
}

export default function KeywordForm ({ formData, submit, themeConfig }) {
  const colors = keywordColors.map(color => ({
    value: color,
    label: <span className='color-picker-choose iblock' title={color} style={{ backgroundColor: themeConfig[color] }} />
  }))
  return (
    <Form
      initialValues={formData}
      onValuesChange={(_, { keywords = [] }) => {
        if (keywords.every(rule => checkPattern(rule?.keyword))) submit({ keywords })
      }}
    >
      <Form.List name='keywords'>
        {(fields, { add, remove }) => (
          <>
            {fields.map(({ key, name }) => (
              <div key={key} className='settings-keyword'>
                <Form.Item name={[name, 'color']} noStyle>
                  <Select aria-label={e('color')} options={colors} />
                </Form.Item>
                <Form.Item
                  name={[name, 'keyword']}
                  rules={[{ validator: (_, v) => checkPattern(v) ? Promise.resolve() : Promise.reject(new Error(settingsText('settingsInvalidPattern'))) }]}
                >
                  <Input aria-label={e('keyword')} />
                </Form.Item>
                <Button aria-label={e('del')} icon={<MinusCircleOutlined />} onClick={() => remove(name)} />
              </div>
            ))}
            <Button
              className='mg1t' type='dashed' icon={<PlusOutlined />}
              onClick={() => add({ color: 'red', keyword: '' })}
            >
              {e('keyword')}
            </Button>
          </>
        )}
      </Form.List>
    </Form>
  )
}
