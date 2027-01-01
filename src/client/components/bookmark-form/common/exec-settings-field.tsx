/**
 * bookmark form - exec settings field
 * Renders exec path and arguments fields for Windows/Mac/Linux
 */
import React from 'react'
import { Form, Input, Select, Space } from 'antd'
import { formItemLayout } from '../../../common/form-layout'
import type { ExecKey, Executables } from '../../../models/session-types'

const FormItem = Form.Item

export default function ExecSettingsField () {
  const platforms = ['Linux', 'Mac', 'Windows'] as const
  return platforms.map((platform) => {
    const label: ExecKey = `exec${platform}`
    return (
      <React.Fragment key={platform}>
        <FormItem
          {...formItemLayout}
          label={label}
        >
          <Space.Compact className='width-100'>
            <FormItem<Executables> noStyle name={label}>
              <Input
                placeholder={`${platform} exec path`}
                maxLength={500}
              />
            </FormItem>
            <FormItem<Executables>
              noStyle
              name={`${label}Args`}
            >
              <Select<string[]>
                mode='tags'
                placeholder={`${platform} exec arguments`}
                tokenSeparators={['\n']}
              />
            </FormItem>
          </Space.Compact>
        </FormItem>
      </React.Fragment>
    )
  })
}
