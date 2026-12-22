import { Button, Dropdown, Select, Switch } from 'antd'
import { SettingOutlined } from '@ant-design/icons'
import { useTransferPreferences, setTransferPreferences } from './transfer-panel'

function delays (zh) {
  return [0, 5, 10, 30].map(value => ({
    value,
    label: value ? value + (zh ? ' 秒后关闭' : ' s after completion') : (zh ? '不自动关闭' : 'Keep open')
  }))
}

export function TransferPreference ({ id, name, zh }) {
  const prefs = useTransferPreferences()
  const onChange = value => setTransferPreferences({ [name]: value })
  return name === 'autoOpen'
    ? <Switch id={id} checked={prefs.autoOpen} onChange={onChange} />
    : <Select id={id} options={delays(zh)} value={prefs.delay} onChange={onChange} />
}

export default function TransferOptions ({ zh }) {
  const { delay } = useTransferPreferences()
  const title = zh ? '传输窗口设置' : 'Transfer panel settings'
  const items = [
    {
      type: 'group',
      label: zh ? '传输列表清空后' : 'When the queue is empty',
      children: delays(zh).map(({ value, label }) => ({ key: String(value), label }))
    },
    { type: 'divider' },
    { key: 'reset', label: zh ? '恢复自适应尺寸' : 'Reset to adaptive size' }
  ]
  function handleClick ({ key }) {
    setTransferPreferences(key === 'reset' ? { width: 680, height: null } : { delay: Number(key) })
  }
  return (
    <Dropdown
      trigger={['click']} placement='bottomRight'
      menu={{ items, selectedKeys: [String(delay)], selectable: true, onClick: handleClick }}
    >
      <Button type='text' size='small' icon={<SettingOutlined />} aria-label={title} title={title} />
    </Dropdown>
  )
}

export function TransferResize ({ zh }) {
  const title = zh ? '拖动调整宽高，双击恢复默认尺寸' : 'Drag to resize, double-click to reset'
  function start (event) {
    if (event.button !== 0) return
    event.preventDefault()
    const grip = event.currentTarget
    const panel = grip.closest('.transfer-list-card')
    const height = panel.offsetHeight
    const width = panel.offsetWidth
    const { clientX, clientY } = event
    let size
    grip.setPointerCapture(event.pointerId)
    grip.onpointermove = move => {
      const h = Math.min(window.innerHeight - 108, Math.max(235, height + clientY - move.clientY))
      const w = Math.max(680, Math.min(window.innerWidth - 56, width + move.clientX - clientX))
      size = { width: Math.round(w), height: Math.round(h) }
      panel.style.setProperty('--panel-width', size.width + 'px')
      panel.style.setProperty('--panel-height', size.height + 'px')
    }
    // Persist the requested size, not a potentially animated popover box.
    grip.onpointerup = grip.onlostpointercapture = () => {
      grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null
      if (size) setTransferPreferences(size)
    }
  }
  function reset () {
    setTransferPreferences({ width: 680, height: null })
  }
  return (
    <div className='transfer-resize' title={title} onPointerDown={start} onDoubleClick={reset} />
  )
}
