import { useState, useEffect, type ComponentType, type ReactNode } from 'react'
import { CheckOutlined, CloseOutlined } from '@ant-design/icons'
import { Space } from 'antd'
import './input-confirm-common.styl'

interface ConfirmProps<Value> {
  value: Value
  onChange: (value: Value) => void
  getConfirmedValue?: () => Value
  className?: string
  addonBefore?: ReactNode
  addonAfter?: ReactNode
}

export type ConfirmInputProps<Props, Value> = Omit<Props, 'value' | 'onChange' | 'onBlur'> & ConfirmProps<Value>

// Text controls emit an event. InputNumber emits the value directly.
type InputChange<Value> = Value | { target: { value: Value } }

interface CommonProps<Value> extends ConfirmProps<Value> {
  inputComponent: ComponentType<{
    value: Value
    onChange: (change: InputChange<Value>) => void
    onBlur: () => void
  }>
}

export default function InputConfirmCommon<Value extends string | number | null> ({
  value,
  onChange,
  getConfirmedValue,
  inputComponent: InputComponent,
  addonBefore,
  addonAfter,
  ...rest
}: CommonProps<Value>) {
  const [localValue, setLocalValue] = useState(value)
  const [isEditing, setIsEditing] = useState(false)

  useEffect(() => {
    setLocalValue(value)
  }, [value])

  function handleChange (e: InputChange<Value>) {
    const newValue = e !== null && typeof e === 'object' ? e.target.value : e
    setLocalValue(newValue)
    setIsEditing(true)
  }

  function handleConfirm () {
    onChange(localValue)
    // A synchronous editor can normalize or decline the draft without
    // changing the value prop. Show what it actually committed.
    if (getConfirmedValue) setLocalValue(getConfirmedValue())
    setIsEditing(false)
  }

  function handleCancel () {
    setLocalValue(value)
    setIsEditing(false)
  }

  function handleBlur () {
    if (isEditing) {
      handleConfirm()
    }
  }

  const icons = isEditing
    ? (
      <>
        <CheckOutlined
          onClick={handleConfirm}
          className='mg1x pointer'
        />
        <CloseOutlined
          onClick={handleCancel}
          className='pointer'
        />
      </>
      )
    : null
  const { className, ...restProps } = rest
  const cls = className ? `${className} input-confirm` : 'input-confirm'
  const beforeAddon = addonBefore || null
  const afterAddon = addonAfter || icons
    ? (
      <Space.Addon>
        {addonAfter}
        {icons}
      </Space.Addon>
      )
    : null

  const childProps = {
    ...restProps,
    value: localValue,
    onChange: handleChange,
    onBlur: handleBlur
  }

  const inputElement = <InputComponent {...childProps} />

  return (
    <Space.Compact className={cls}>
      {beforeAddon}
      {inputElement}
      {afterAddon}
    </Space.Compact>
  )
}
