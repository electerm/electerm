import { useState } from 'react'
import { Input, InputNumber, Space, Modal } from 'antd'
import { ColorPicker } from '../bookmark-form/common/color-picker.tsx'
import FontSelect from '../common/font-select'

const e = window.translate

export interface TextBackground {
  terminalBackgroundText: string
  terminalBackgroundTextSize: number
  terminalBackgroundTextColor: string
  terminalBackgroundTextFontFamily: string
}

interface Props {
  initial: TextBackground
  onLiveChange?<Key extends keyof TextBackground>(value: TextBackground[Key], key: Key): void
  onOk(draft: TextBackground): void
  onCancel(): void
}

export default function TextBgModal ({ initial, onLiveChange, onOk, onCancel }: Props) {
  const [draft, setDraft] = useState(initial)
  const values = onLiveChange ? initial : draft
  function change<Key extends keyof TextBackground> (key: Key, value: TextBackground[Key]) {
    if (onLiveChange) onLiveChange(value, key)
    else setDraft(previous => ({ ...previous, [key]: value }))
  }
  const setColor = (v: string) => change('terminalBackgroundTextColor', v)
  return (
    <Modal
      title={e('editWithTextEditor')} open onCancel={onCancel} width={500}
      footer={onLiveChange ? null : undefined} onOk={() => onOk(draft)}
      okText={e('ok')} cancelText={e('cancel')}
    >
      <Space orientation='vertical' size='middle' className='width-100'>
        <div>
          <label htmlFor='background-text'>{e('fullContent')}</label>
          <Input.TextArea
            id='background-text' value={values.terminalBackgroundText}
            onChange={ev => change('terminalBackgroundText', ev.target.value)}
            rows={4} maxLength={500}
          />
        </div>
        <div>
          <label htmlFor='background-size'>{e('fontSize')}</label>
          <InputNumber
            id='background-size' className='width-100' value={values.terminalBackgroundTextSize}
            onChange={v => v !== null && Number.isFinite(v) && change('terminalBackgroundTextSize', v)}
            min={12} max={200}
          />
        </div>
        <div>
          <label htmlFor='background-color'>{e('color')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ColorPicker value={values.terminalBackgroundTextColor} onChange={setColor} />
            <Input
              id='background-color' value={values.terminalBackgroundTextColor}
              onChange={ev => setColor(ev.target.value)} placeholder='#ffffff'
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
