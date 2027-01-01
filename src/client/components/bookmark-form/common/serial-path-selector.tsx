import { useEffect } from 'react'
import { ReloadOutlined } from '@ant-design/icons'
import { AutoComplete, Spin, Form } from 'antd'
import { formItemLayout } from '../../../common/form-layout'
import type { SerialPortInfo } from '../../../types/ipc'
import type { ClientStore } from '../../../types/platform'

const FormItem = Form.Item
const e = window.translate

interface Props {
  serials?: readonly SerialPortInfo[]
  loaddingSerials?: boolean
  store?: Pick<ClientStore, 'handleGetSerials'>
  trim?: (value: string) => string
}

export default function SerialPathSelector ({
  serials = [],
  loaddingSerials,
  store = window.store,
  ...props
}: Props) {
  useEffect(() => {
    store.handleGetSerials()
  }, [store])

  return (
    <FormItem
      {...formItemLayout}
      label='path'
      rules={[{
        required: true, message: 'path required'
      }]}
      normalize={props.trim}
    >
      <FormItem noStyle name='path'>
        <AutoComplete
          options={serials.map(d => {
            return {
              value: d.path
            }
          })}
        />
      </FormItem>
      <Spin spinning={loaddingSerials}>
        <span onClick={store.handleGetSerials} className='pointer'>
          <ReloadOutlined /> {e('reload')} serials
        </span>
      </Spin>
    </FormItem>
  )
}
