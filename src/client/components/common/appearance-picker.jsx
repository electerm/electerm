import { useState } from 'react'
import { ColorPicker, Modal, Popover } from 'antd'
import { CheckOutlined, DownOutlined, FolderOutlined, UpOutlined } from '@ant-design/icons'
import { builtinIconValue, normalizeIcon } from '../../common/icon-value'
import { getRandomHexColor } from '../../common/rand-hex-color'
import IconPicker from './icon-picker'
import ItemIcon from './item-icon'
import './appearance-picker.styl'

const label = (cn, en) => /^zh/i.test(window.store.config.language || window.initLanguage) ? cn : en
const colors = ['#54aeff', '#42c9a1', '#ab94ff', '#ffae52', '#f77979', '#df84cb', '#90a3b9']
const icons = ['', 'server', 'database', 'cloud', 'docker', 'ubuntu', 'nginx', 'mysql']

export function AppearancePanel ({ icon, color, onColorChange, onIconChange, folder }) {
  const [expanded, setExpanded] = useState(false)
  const current = normalizeIcon(icon)
  const hex = typeof color === 'string' ? color.toLowerCase() : ''
  const custom = current && !icons.some(key => key && builtinIconValue(key) === current)
  const presets = custom ? [...icons.slice(0, -1), null] : icons
  const palette = hex && !colors.includes(hex) ? [...colors.slice(0, -1), hex] : colors
  return (
    <div className='appearance-picker-panel'>
      <div className='appearance-heading'>
        <strong>{label('图标', 'Icon')}</strong>
        <button type='button' aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? label('收起图标库', 'Show less') : label('全部图标', 'All icons')}
          {expanded ? <UpOutlined /> : <DownOutlined />}
        </button>
      </div>
      <div className='bm-icons'>
        {presets.map(key => {
          const value = key === null ? current : key ? builtinIconValue(key) : ''
          const title = key === null ? current.split(/[\\/]/).pop().replace(/^icon:/, '') : key || (folder ? window.translate('folder') : label('仅颜色', 'Color only'))
          return (
            <button type='button' key={value} title={title} aria-label={title} aria-pressed={current === value} onClick={() => onIconChange(value)}>
              <ItemIcon icon={value} color={color} size={21} fallback={folder ? <FolderOutlined style={{ color }} /> : undefined} />
            </button>
          )
        })}
      </div>
      {expanded && (
        <IconPicker
          icon={current}
          onChange={v => { onIconChange(v); setExpanded(false) }}
        />
      )}
      <div className='appearance-heading'>
        <strong>{label('颜色', 'Color')}</strong>
        <code>{hex || label('默认', 'Default')}</code>
        <button type='button' onClick={() => onColorChange(getRandomHexColor())}>{label('随机', 'Random')}</button>
        <ColorPicker
          value={color || colors[0]} disabledAlpha
          onChange={v => onColorChange(v.toHexString())}
        >
          <button type='button'>{label('自定义颜色', 'Custom color')}<DownOutlined /></button>
        </ColorPicker>
      </div>
      <div className='bm-colors'>
        {palette.map(c => (
          <button type='button' key={c} title={c} aria-label={c} aria-pressed={c === hex} onClick={() => onColorChange(c)}>
            <span style={{ backgroundColor: c }}>{c === hex && <CheckOutlined />}</span>
          </button>
        ))}
        <button type='button' title={label('默认颜色', 'Default color')} aria-label={label('默认颜色', 'Default color')} aria-pressed={!hex} onClick={() => onColorChange('')}>
          <span className='appearance-clear' />
        </button>
      </div>
    </div>
  )
}

export default function AppearancePicker ({ disabled, ...props }) {
  const [open, setOpen] = useState(false)
  const title = label('图标与颜色', 'Icon & color')
  const panel = <AppearancePanel {...props} />
  const trigger = (
    <button
      type='button' className='appearance-picker-trigger' title={title} aria-label={title}
      aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}
      onKeyDown={ev => { if (ev.key === 'Escape') setOpen(false) }}
    >
      <ItemIcon icon={props.icon} color={props.color} size={15} />
      {label('图标与颜色', 'Style')}<DownOutlined />
    </button>
  )
  if (disabled) return trigger
  if (window.store.isMobile || window.innerWidth < 520) {
    return (
      <>
        {trigger}
        <Modal title={title} open={open} footer={null} centered destroyOnHidden onCancel={() => setOpen(false)}>
          {panel}
        </Modal>
      </>
    )
  }
  return (
    <Popover
      classNames={{ root: 'appearance-popover' }} content={panel}
      trigger='click' open={open} placement='bottomLeft' onOpenChange={setOpen} destroyOnHidden
    >
      {trigger}
    </Popover>
  )
}
