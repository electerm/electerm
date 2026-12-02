import { useState } from 'react'
import { Input, InputNumber, Space, Modal } from 'antd'
import { ColorPicker } from '../bookmark-form/common/color-picker.jsx'
import FontSelect from '../common/font-select'

const e = window.translate

export default function TextBgModal ({ initial, onLiveChange, onOk, onCancel }) {
  const [draft, setDraft] = useState(initial)
  const values = onLiveChange ? initial : draft
  function change (key, value) {
    if (onLiveChange) onLiveChange(value, key)
    else setDraft(previous => ({ ...previous, [key]: value }))
  }
  const setColor = v => change('terminalBackgroundTextColor', v)
  return (
    <Modal
      title={e('terminalBackgroundText')} open onCancel={onCancel} width={500}
      footer={onLiveChange ? null : undefined} onOk={() => onOk(draft)}
      okText={e('ok')} cancelText={e('cancel')}
    >
      <Space orientation='vertical' size='middle' className='width-100'>
        <div>
          <label htmlFor='background-text'>{e('text')}</label>
          <Input.TextArea
            id='background-text' value={values.terminalBackgroundText}
            onChange={ev => change('terminalBackgroundText', ev.target.value)}
            placeholder={e('enterTextForBackground')} rows={4} maxLength={500}
          />
        </div>
        <div>
          <label htmlFor='background-size'>{e('fontSize')}</label>
          <InputNumber
            id='background-size' className='width-100' value={values.terminalBackgroundTextSize}
            onChange={v => Number.isFinite(v) && change('terminalBackgroundTextSize', v)}
            min={12} max={200}
          />
        </div>
        <div>
          <label htmlFor='background-color'>{e('textColor')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ColorPicker value={values.terminalBackgroundTextColor} onChange={setColor} />
            <Input
              id='background-color' value={values.terminalBackgroundTextColor}
              onChange={ev => setColor(ev.target.value)} placeholder={e('colorValue')}
            />
          </div>
        </div>
        <div>
          <label htmlFor='background-font'>{e('fontFamily')}</label>
          <FontSelect
            id='background-font' value={values.terminalBackgroundTextFontFamily.split(/, */).filter(Boolean)}
            onChange={fonts => change('terminalBackgroundTextFontFamily', fonts.join(', '))}
          />
        </div>
      </Space>
    </Modal>
  )
}
