import type { ComponentProps } from 'react'
import { Input } from 'antd'
import InputConfirmCommon, { type ConfirmInputProps } from './input-confirm-common'

const { TextArea } = Input

type Props = ConfirmInputProps<ComponentProps<typeof TextArea>, string>

export default function TextareaConfirm (props: Props) {
  return (
    <InputConfirmCommon
      {...props}
      inputComponent={TextArea}
    />
  )
}
