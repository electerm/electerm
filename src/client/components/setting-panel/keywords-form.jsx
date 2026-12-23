import { useState } from 'react'
import { Button, Form, Input, Pagination, Select } from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { keywordColors } from '../../common/setting-options'

const e = window.translate
const pageSize = 10

function checkPattern (value) {
  try {
    RegExp(value || '', 'gi')
    return true
  } catch {
    return false
  }
}

export default function KeywordForm ({ formData, submit, themeConfig }) {
  const [form] = Form.useForm()
  const [page, setPage] = useState(1)
  const [invalidPage, setInvalidPage] = useState(false)
  const start = (page - 1) * pageSize
  const colors = keywordColors.map(color => ({
    value: color,
    label: <span className='color-picker-choose iblock' title={color} style={{ backgroundColor: themeConfig[color] }} />
  }))
  return (
    <Form
      form={form}
      initialValues={formData}
      onValuesChange={() => {
        // The change event only includes mounted fields. Keep the other pages too.
        const keywords = form.getFieldValue('keywords')
        const invalid = keywords.findIndex(rule => !checkPattern(rule?.keyword))
        setInvalidPage(invalid >= start && invalid < start + pageSize)
        if (invalid === -1) submit({ keywords })
      }}
    >
      <Form.List name='keywords'>
        {(fields, { add, remove }) => (
          <>
            {fields.slice(start, start + pageSize).map(({ key, name }) => (
              <div key={key} className='settings-keyword'>
                <Form.Item name={[name, 'color']} noStyle>
                  <Select aria-label={e('color')} options={colors} />
                </Form.Item>
                <Form.Item
                  name={[name, 'keyword']}
                  rules={[{ type: 'regexp' }]} messageVariables={{ label: e('keyword') }}
                >
                  <Input aria-label={e('keyword')} />
                </Form.Item>
                <Button
                  aria-label={e('del')} icon={<MinusCircleOutlined />}
                  onClick={() => {
                    remove(name)
                    if (page > 1 && fields.length === start + 1) setPage(page - 1)
                  }}
                />
              </div>
            ))}
            <Pagination
              className='mg1t' size='small' hideOnSinglePage showSizeChanger={false}
              total={fields.length} pageSize={pageSize} current={page}
              disabled={invalidPage} onChange={setPage}
            />
            <Button
              className='mg1t' type='dashed' icon={<PlusOutlined />}
              disabled={invalidPage}
              onClick={() => {
                add({ color: 'red', keyword: '' })
                setPage(Math.floor(fields.length / pageSize) + 1)
              }}
            >
              {e('keyword')}
            </Button>
          </>
        )}
      </Form.List>
    </Form>
  )
}
