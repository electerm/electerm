import type { ComponentProps } from 'react'
import { Input } from 'antd'
import InputConfirmCommon, { type ConfirmInputProps } from './input-confirm-common'

type Props = ConfirmInputProps<ComponentProps<typeof Input>, string>

export default function InputConfirm (props: Props) {
  return (
    <InputConfirmCommon
      inputComponent={Input}
      {...props}
    />
  )
}
