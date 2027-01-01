import type { ComponentProps } from 'react'
import InputNumberConfirm from '../common/input-number-confirm'
import { isNumber, isNaN } from 'lodash-es'

type InputProps = ComponentProps<typeof InputNumberConfirm>

interface NumberConfigProps extends Pick<InputProps, 'min' | 'max' | 'step' | 'onChange'> {
  value: number | null | undefined
  defaultValue: number
  cls?: string
  title?: string
  extraDesc?: string
  width?: number
}

export default function NumberConfig ({
  min,
  max,
  cls,
  title = '',
  value = null,
  defaultValue,
  onChange,
  step,
  extraDesc,
  width = 136
}: NumberConfigProps) {
  const opts: InputProps = {
    step,
    value,
    min,
    max,
    onChange,
    placeholder: String(defaultValue)
  }
  if (title) {
    opts.formatter = v => `${title}${extraDesc || ''}: ${v}`
    opts.parser = (v) => {
      let vv = isNumber(v)
        ? v
        : Number(v?.split(': ')[1])
      if (isNaN(vv)) {
        vv = defaultValue
      }
      return vv
    }
    opts.style = {
      width: width + 'px'
    }
  }
  return (
    <div className={`pd2b ${cls || ''}`}>
      <InputNumberConfirm
        {...opts}
      />
    </div>
  )
}
