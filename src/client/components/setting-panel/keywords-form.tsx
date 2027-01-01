import type { Keyword } from '../../common/keyword-presets'
import type { TerminalTheme } from '../../common/terminal-theme'
import { useState } from 'react'
import { Button, Form, Input, Pagination, Select } from 'antd'
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import { keywordColors } from '../../common/setting-options'
import { validationError } from './page-settings'
import { useSettingsLocale } from './settings-antd-locale'

const e = window.translate
const pageSize = 10

interface FormData {
  keywords: Keyword[]
}

interface Props {
  formData: FormData
  submit(patch: FormData): void
  themeConfig: TerminalTheme['themeConfig']
}

function invalidPatterns (keywords: Keyword[]) {
  const invalid = new Set<number>()
  if (!Array.isArray(keywords)) return invalid
  keywords.forEach((rule, index) => {
    try {
      RegExp(rule?.keyword || '', 'gi')
    } catch {
      invalid.add(index)
    }
  })
  return invalid
}

export default function KeywordForm ({ formData, submit, themeConfig }: Props) {
  const [form] = Form.useForm<FormData>()
  const [page, setPage] = useState(1)
  const [invalid, setInvalid] = useState(() => invalidPatterns(formData.keywords))
  const start = (page - 1) * pageSize
  const locale = useSettingsLocale(window.store.config.language || window.initLanguage)
  const errorMessage = (label: string) => validationError(locale.Form.defaultValidateMessages.types.regexp, { label, type: 'RegExp' }).message
  const hiddenError = [...invalid].find(index => index < start || index >= start + pageSize)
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
        const keywords: Keyword[] = form.getFieldValue('keywords')
        const errors = invalidPatterns(keywords)
        setInvalid(errors)
        if (!errors.size) submit({ keywords })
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
                  validateStatus={invalid.has(name) ? 'error' : undefined}
                  help={invalid.has(name) ? errorMessage(e('keyword')) : undefined}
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
              onChange={setPage}
            />
            {hiddenError !== undefined && (
              <Button danger type='link' onClick={() => setPage(Math.floor(hiddenError / pageSize) + 1)}>
                {errorMessage(e('keyword') + ' #' + (hiddenError + 1))}
              </Button>
            )}
            <Button
              className='mg1t' type='dashed' icon={<PlusOutlined />}
              disabled={invalid.size > 0}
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
