/**
 * bookmark form
 */
import type { ComponentProps } from 'react'
import { Form } from 'antd'
import TerminalBackgroundConfig from '../../setting-panel/terminal-bg-config'
import { formItemLayout } from '../../../common/form-layout'

const FormItem = Form.Item

const e = window.translate

type BackgroundProps = ComponentProps<typeof TerminalBackgroundConfig>

interface ControlProps {
  value?: BackgroundProps['config']
  onChange?: (value: BackgroundProps['config']) => void
}

// Custom form control that implements the antd form control interface
const TerminalBgControl = ({ value, onChange }: ControlProps) => {
  if (!value) return null
  const handleChange: BackgroundProps['onChangeValue'] = (newValue, name) => {
    const updatedValue = {
      ...value,
      [name]: newValue
    }
    onChange?.(updatedValue)
  }

  const handleBatchUpdate = (updates: BackgroundProps['config']) => {
    const updatedValue = {
      ...value,
      ...updates
    }
    onChange?.(updatedValue)
  }

  return (
    <TerminalBackgroundConfig
      config={value}
      onChangeValue={handleChange}
      batchUpdate={handleBatchUpdate}
      name='terminalBackgroundImagePath'
    />
  )
}

export default function renderTermBg () {
  const formProps = {
    ...formItemLayout,
    name: 'terminalBackground',
    label: e('terminalBackgroundImage')
  }
  return (
    <FormItem {...formProps}>
      <TerminalBgControl />
    </FormItem>
  )
}
