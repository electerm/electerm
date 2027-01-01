import { backgroundOptions } from '../../common/setting-options'
import { useState } from 'react'
import {
  AutoComplete,
  Button,
  Tooltip,
  Input,
  InputNumber
} from 'antd'
import {
  noTerminalBgValue,
  textTerminalBgValue
} from '../../common/constants'
import defaultSettings from '../../common/default-setting'
import NumberConfig from './number-config'
import TextBgModal, { type TextBackground } from './text-bg-modal.tsx'
import Upload from '../common/upload'

const e = window.translate

type Defaults = typeof defaultSettings
type BackgroundKey = Extract<keyof Defaults, `terminalBackground${string}`>
type FilterKey = Extract<BackgroundKey, `terminalBackgroundFilter${string}`>
type Background = Partial<Pick<Defaults, BackgroundKey>>

interface FilterOptions {
  step: number
  min: number
  max: number
  cls: string
}

interface Props {
  name: 'terminalBackgroundImagePath'
  config: Background
  isGlobal?: boolean
  onChangeValue<Key extends BackgroundKey>(
    value: Defaults[Key] | (Key extends FilterKey ? null : never), name: Key
  ): void
  batchUpdate?(patch: Background): void
}

export default function TerminalBackgroundConfig ({
  onChangeValue,
  name,
  config,
  isGlobal = false,
  batchUpdate
}: Props) {
  if (!config) {
    return null
  }
  const [showTextModal, setShowTextModal] = useState(false)
  const value = config[name]
  const defaultValue = defaultSettings[name]
  const onChange = (v: string) => onChangeValue(v, name)
  const after = (
    <Upload
      beforeUpload={(file) => {
        if (file.fileContent !== undefined) {
          return
        }
        const filePath = file.filePath
        onChangeValue(filePath, name)
      }}
    >
      <span>{e('chooseFile')}</span>
    </Upload>
  )

  const dataSource = backgroundOptions(e, isGlobal)

  // Add custom text background option if text is configured
  if (value === textTerminalBgValue && config.terminalBackgroundText) {
    const text = config.terminalBackgroundText
    // Clean up the text for display: remove line breaks, trim whitespace
    const cleanText = text.replace(/\s+/g, ' ').trim()
    // Create a more user-friendly truncation
    const truncatedText = cleanText.length > 25
      ? cleanText.substring(0, 25) + '...'
      : cleanText
    dataSource[2] = {
      value: textTerminalBgValue,
      desc: `📝 "${truncatedText}"`
    }
  }

  const handleTextBgClick = () => {
    if (isGlobal && value !== textTerminalBgValue) onChange(textTerminalBgValue)
    setShowTextModal(true)
  }

  const handleTextBgModalOk = (values: TextBackground) => {
    const updates = { ...values, [name]: textTerminalBgValue }
    if (batchUpdate) batchUpdate(updates)
    else Object.entries(updates).forEach(([key, v]) => onChangeValue(v, key as BackgroundKey))
    setShowTextModal(false)
  }

  const numberOpts = { step: 0.05, min: 0, max: 1, cls: 'bg-img-setting' }

  function renderNumber (name: FilterKey, options: FilterOptions, title = '', width = 136) {
    const value = config[name]
    const defaultValue = defaultSettings[name]
    const {
      step = 1,
      min,
      max,
      cls
    } = options
    if (isGlobal) {
      return (
        <label className='background-filter'>
          <span>{title}</span>
          <InputNumber
            value={value ?? defaultValue} min={min} max={max} step={step}
            onChange={v => v !== null && Number.isFinite(v) && v >= min && v <= max && onChangeValue(v, name)}
          />
        </label>
      )
    }
    const opts = {
      value,
      min,
      max,
      onChange: (v: number | null) => {
        onChangeValue(v, name)
      },
      defaultValue,
      title,
      width,
      step,
      cls
    }
    return (
      <NumberConfig {...opts} />
    )
  }

  const renderFilter = () => {
    if (config[name] === noTerminalBgValue || config[name] === 'index' || config[name] === textTerminalBgValue) return

    return (
      <div>
        {
          renderCoverMode()
        }
        {
          renderNumber(
            'terminalBackgroundFilterOpacity',
            numberOpts,
            e('opacity')
          )
        }
        {
          renderNumber(
            'terminalBackgroundFilterBlur',
            { ...numberOpts, min: 0, max: 50, step: 0.5 },
            e('blur')
          )
        }
        {
          renderNumber(
            'terminalBackgroundFilterBrightness',
            { ...numberOpts, min: 0, max: 10, step: 0.1 },
            e('brightness')
          )
        }
        {
          renderNumber(
            'terminalBackgroundFilterGrayscale',
            numberOpts,
            e('grayscale')
          )
        }
        {
          renderNumber(
            'terminalBackgroundFilterContrast',
            { ...numberOpts, min: 0, max: 10, step: 0.1 },
            e('contrast')
          )
        }
      </div>
    )
  }

  // Cover mode only makes sense for a user-picked image. Every non-image
  // value (default / none / text / index / randomShape) already renders the
  // way it should, so the button is hidden for those.
  const isUserImage = !!value &&
    value !== noTerminalBgValue &&
    value !== textTerminalBgValue &&
    value !== 'index' &&
    value !== 'randomShape'

  // A `bg-img-setting` wrapper is what makes this sit in the same inline-block
  // row as the filter inputs below (see setting.styl), rather than a Switch
  // with its own line and spacing.
  const renderCoverMode = () => {
    if (!isUserImage) {
      return null
    }
    const checked = !!config.terminalBackgroundCoverMode
    return (
      <div className='pd2b bg-img-setting'>
        <Button
          type={checked ? 'primary' : 'default'}
          onClick={() => onChangeValue(!checked, 'terminalBackgroundCoverMode')}
        >
          {e('coverMode')}
        </Button>
      </div>
    )
  }

  const renderBgOption = (item: typeof dataSource[number]) => {
    return {
      value: item.value,
      label: item.desc
    }
  }
  return (
    <div className='pd2b'>
      <div className='pd1b'>
        <Tooltip
          title={e('examples') + ' · https://example.com/image.png · /path/to/image.png'}
        >
          <AutoComplete
            value={value}
            id={isGlobal ? 'setting-' + name : undefined}
            onChange={v => v !== textTerminalBgValue && onChange(v)}
            onSelect={v => v === textTerminalBgValue && handleTextBgClick()}
            placeholder={defaultValue}
            className='width-100'
            options={dataSource.map(renderBgOption)}
          >
            <Input
              suffix={after}
            />
          </AutoComplete>
        </Tooltip>
      </div>

      {
        renderFilter()
      }

      {showTextModal && (
        <TextBgModal
          initial={{
            terminalBackgroundText: config.terminalBackgroundText ?? '',
            terminalBackgroundTextSize: config.terminalBackgroundTextSize ?? 48,
            terminalBackgroundTextColor: config.terminalBackgroundTextColor ?? '#ffffff',
            terminalBackgroundTextFontFamily: config.terminalBackgroundTextFontFamily ?? 'monospace'
          }}
          onLiveChange={isGlobal ? onChangeValue : undefined}
          onOk={handleTextBgModalOk}
          onCancel={() => setShowTextModal(false)}
        />
      )}
    </div>
  )
}

TerminalBackgroundConfig.displayName = 'TerminalBackgroundConfig'
