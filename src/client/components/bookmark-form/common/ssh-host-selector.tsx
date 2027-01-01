import { Form, type FormInstance } from 'antd'
import type { ClipboardEvent, FocusEvent } from 'react'
import type { BookmarkFormValues } from '../../../types/bookmark-form'
import InputAutoFocus from '../../common/input-auto-focus.tsx'
import { formItemLayout } from '../../../common/form-layout.ts'

const FormItem = Form.Item
const e = window.translate

type HostForm = FormInstance<BookmarkFormValues>

interface Props {
  ips?: readonly string[]
  form: HostForm
  useIp: (form: HostForm, ip: string) => void
  onPaste: (event: ClipboardEvent<globalThis.HTMLInputElement>, form: HostForm) => void
  onBlur?: (event: FocusEvent<globalThis.HTMLInputElement>) => void
  trim?: (value: string) => string
}

export default function SshHostSelector ({ ips = [], useIp, form, onPaste }: Props) {
  function renderIps () {
    return ips.map(ip => {
      return (
        <div
          key={ip}
          className='iblock mg2r pointer ip-item'
          onClick={() => useIp(form, ip)}
        >
          <b>{ip}</b>
          <span
            className='mg1l item-item-use'
          >
            {e('use')}
          </span>
        </div>
      )
    })
  }

  return (
    <FormItem
      {...formItemLayout}
      label={e('host')}
      hasFeedback
      rules={[{
        max: 520, message: '520 chars max'
      }, {
        required: true, message: 'host required'
      }]}
    >
      {
        ips.length
          ? renderIps()
          : (
            <div className='dns-section'>
              hostname or ip
            </div>
            )
      }
      <FormItem noStyle name='host'>
        <InputAutoFocus
          skipOnMobile
          name='host'
          onPaste={e => onPaste(e, form)}
        />
      </FormItem>
    </FormItem>
  )
}
