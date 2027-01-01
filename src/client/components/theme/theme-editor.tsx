import ThemeEditSlot from './theme-edit-slot'
import type { ThemeColors } from '../../types/theme-panel'

const e = window.translate

interface Props {
  colors: ThemeColors
  disabled: boolean
  onChange: (color: string, name: string) => void
}

export default function ThemeEditor ({ colors, disabled, onChange }: Props) {
  function section (title: string, palette: ThemeColors['themeConfig'], prefix = '') {
    return (
      <section className='theme-colors'>
        <h3>{title}</h3>
        <div className='theme-color-grid'>
          {Object.entries(palette).map(([key, value]) => value !== undefined && (
            <ThemeEditSlot
              key={key}
              name={key}
              value={value}
              disabled={disabled}
              onChange={color => onChange(color, prefix + key)}
            />
          ))}
        </div>
      </section>
    )
  }
  return (
    <div className='editor-u-picker'>
      {section('UI', colors.uiThemeConfig)}
      {section(e('terminal'), colors.themeConfig, 'terminal:')}
    </div>
  )
}
