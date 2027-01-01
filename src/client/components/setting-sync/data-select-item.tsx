import { Checkbox, type CheckboxProps } from 'antd'
import type { syncDataMaps } from '../../common/constants'

interface Props {
  title: string
  checked: boolean
  value: keyof typeof syncDataMaps
  onChange: NonNullable<CheckboxProps['onChange']>
}

export default function DataSelectItem (props: Props) {
  const {
    title,
    checked,
    value,
    onChange
  } = props
  const boxProps = {
    checked,
    onChange,
    'data-key': value
  }
  return (
    <Checkbox
      key={value}
      {...boxProps}
    >
      {title}
    </Checkbox>
  )
}
