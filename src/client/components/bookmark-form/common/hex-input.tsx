import { Input, type InputProps } from 'antd'
import { useState, type ChangeEvent } from 'react'
import { CheckOutlined } from '@ant-design/icons'

type HexInputProps = Omit<InputProps, 'value' | 'onChange'> & {
  value?: string
  onChange: (color: string) => void
}

export const HexInput = (props: HexInputProps) => {
  const [v, setV] = useState((props.value || '').replace('#', ''))
  const handleChange = (event: ChangeEvent<globalThis.HTMLInputElement>) => {
    const vv = event.target.value
    const hexRegex = /^[0-9a-fA-F]{0,6}$/
    if (hexRegex.test(vv)) setV(vv)
  }
  function submit () {
    props.onChange('#' + v)
  }
  function renderAfter () {
    if (!/^[0-9a-fA-F]{6}$/.test(v)) return null
    return <CheckOutlined className='pointer' onClick={submit} />
  }
  return (
    <Input
      prefix='#' {...props}
      value={v}
      onChange={handleChange}
      suffix={renderAfter()}
    />
  )
}
