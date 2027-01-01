import type { ComponentProps } from 'react'
import { InputNumber } from 'antd'
import InputConfirmCommon, { type ConfirmInputProps } from './input-confirm-common'

type Props = ConfirmInputProps<ComponentProps<typeof InputNumber<number>>, number | null> & {
  stringMode?: false
}

export default function InputNumberConfirm (props: Props) {
  return (
    <InputConfirmCommon
      {...props}
      inputComponent={InputNumber<number>}
    />
  )
}
