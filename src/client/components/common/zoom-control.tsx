import InputNumberConfirm from './input-number-confirm'
import {
  Space,
  Tooltip
} from 'antd'
import {
  MinusCircleOutlined,
  PlusCircleOutlined,
  AimOutlined
} from '@ant-design/icons'

const e = window.translate

interface ZoomControlProps {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
}

export default function ZoomControl (props: ZoomControlProps) {
  const {
    value,
    onChange,
    min = 0.25,
    max = 5,
    step = 0.25
  } = props

  const handleChange = (v: number | null) => {
    onChange((v ?? 0) / 100)
  }

  const handleAdd = () => {
    let next = value + step
    if (next > max) next = max
    onChange(next)
  }

  const handleMinus = () => {
    let next = value - step
    if (next < min) next = min
    onChange(next)
  }

  const handleReset = () => {
    onChange(1)
  }

  const isDefault = Math.round(value * 100) === 100

  const resetIcon = isDefault
    ? null
    : (
      <Tooltip title={e('resetzoom')}>
        <AimOutlined
          onClick={handleReset}
          className='pointer font16 mg1r'
        />
      </Tooltip>
      )

  return (
    <InputNumberConfirm
      value={Math.round(value * 100)}
      onChange={handleChange}
      step={1}
      min={min * 100}
      max={max * 100}
      suffix='%'
      addonBefore={
        <Space.Compact>
          {resetIcon}
          <PlusCircleOutlined
            onClick={handleAdd}
            className='mg1r pointer font16'
          />
          <MinusCircleOutlined
            onClick={handleMinus}
            className='pointer font16 mg1r'
          />
        </Space.Compact>
      }
    />
  )
}
