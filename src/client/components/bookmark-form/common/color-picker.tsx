import { useState, type Ref } from 'react'
import { Popover, ColorPicker as AntColorPicker } from 'antd'
import type { Color } from 'antd/es/color-picker'
import { defaultColors, getRandomHexColor } from '../../../common/rand-hex-color.ts'
import { HexInput } from './hex-input.tsx'
import './color-picker.styl'

interface ColorPickerProps {
  value?: string
  onChange: (color: string) => void
  ref?: Ref<globalThis.HTMLDivElement>
  disabled?: boolean
  isRgba?: boolean
  inline?: boolean
}

export function ColorPicker ({ value, onChange, ref, disabled, isRgba, inline }: ColorPickerProps) {
  const [visible, setVisible] = useState(false)

  const handleChange = (color: string) => {
    onChange(color)
    setVisible(false)
  }

  const handleVisibleChange = (vis: boolean) => {
    setVisible(vis)
  }

  function onColorChange (color: Color) {
    handleChange(isRgba ? color.toRgbString() : color.toHexString())
  }

  function renderContent () {
    return (
      <div className='color-picker-box'>
        <div className='fix'>
          <div className='fleft color-picker-defaults'>
            {
              [...defaultColors, 'random'].map((color) => {
                const style = color === 'random' ? { color: '#000' } : { color }
                const p = {
                  className: 'color-picker-unit',
                  style,
                  onClick: () => {
                    if (color === 'random') return handleChange(getRandomHexColor())
                    handleChange(color)
                  }
                }
                return <div {...p} key={color}>● {color === 'random' ? window.translate('generate') : color}</div>
              })
            }
          </div>
          <div className='fright'>
            <AntColorPicker
              value={value}
              onChange={onColorChange}
            />
          </div>
        </div>
        <div className='pd1y'>
          <HexInput value={value} onChange={handleChange} />
        </div>
      </div>
    )
  }

  if (inline) return renderContent()

  const inner = (
    <div ref={ref} className='color-picker-choose' style={{ backgroundColor: value }} />
  )

  if (disabled) return inner

  return (
    <Popover
      content={renderContent()}
      trigger='click'
      open={visible}
      placement='bottomLeft'
      onOpenChange={handleVisibleChange}
    >
      {inner}
    </Popover>
  )
}
