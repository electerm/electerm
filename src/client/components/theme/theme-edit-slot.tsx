import { ColorPicker } from '../bookmark-form/common/color-picker'

interface Props {
  name: string
  value: string
  disabled: boolean
  onChange: (color: string) => void
}

export default function ThemeEditSlot ({ name, value, disabled, onChange }: Props) {
  return (
    <div className='theme-edit-slot'>
      <ColorPicker
        value={value}
        onChange={onChange}
        isRgba={value.startsWith('rgba')}
        disabled={disabled}
      />
      <div className='theme-color-detail'>
        <div className='elli' title={name}>{name}</div>
        <code className='elli' title={value}>{value}</code>
      </div>
    </div>
  )
}
