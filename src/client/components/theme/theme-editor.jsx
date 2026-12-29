import ThemeEditSlot from './theme-edit-slot'

const e = window.translate

export default function ThemeEditor ({ colors, disabled, onChange }) {
  function section (title, palette, prefix = '') {
    return (
      <section className='theme-colors'>
        <h3>{title}</h3>
        <div className='theme-color-grid'>
          {Object.entries(palette).map(([key, value]) => (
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
