import {
  Input,
  Form,
  AutoComplete,
  type FormItemProps
} from 'antd'
import { formItemLayout } from '../../../common/form-layout'
import type { Bookmark } from '../../../store/init-state'

const FormItem = Form.Item
const e = window.translate

interface Props {
  bookmarks: readonly Bookmark[]
  rules?: FormItemProps['rules']
}

export default function renderProxy (props: Props) {
  const proxyTree = props.bookmarks
    .reduce<Record<string, number>>((prev, current) => {
      const { proxy } = current
      if (proxy) {
        const key = String(proxy)
        if (!prev[key]) prev[key] = 1
      }
      return prev
    }, {})
  const options = Object.keys(proxyTree)
    .map(d => {
      return {
        label: d,
        value: d
      }
    })
  return (
    <FormItem
      {...formItemLayout}
      label={e('proxy')}
      hasFeedback
      name='proxy'
      rules={props.rules}
    >
      <AutoComplete options={options}>
        <Input allowClear placeholder='socks5://127.0.0.1:1080' />
      </AutoComplete>
    </FormItem>
  )
}
