import { useState, useRef, useEffect, type ComponentProps, type InputEvent } from 'react'
import { Button, Space, Input, type InputRef } from 'antd'
import { ArrowRightOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { copy, copyFullSelection } from '../../common/clipboard'
import { REMOTE_PASSWORD_MASK, type ParsedQuickConnect } from '../../common/parse-quick-connect'
import message from '../common/message'
import InputAutoFocus from '../common/input-auto-focus'
import HelpIcon from '../common/help-icon'

const e = window.translate
const encodedUserInfo = /[?&]encodedUserInfo=1(?:&|$)/

interface Props {
  batch?: number
  inputOnly?: boolean
}

interface InputState {
  value: string
  encoded?: boolean
}

type QuickConnectTab = Pick<ParsedQuickConnect, 'type' | 'host'> & {
  from: 'quickConnect'
  batch?: number
}

function isRemote (value: string) {
  return /^\s*electerm-remote:\/\//i.test(value) ||
    (/^\s*electerm:\/\//i.test(value) && /[?&](type|tp)=electerm-remote(?:&|$)/.test(value))
}

function connectWithOptions (opts: ParsedQuickConnect, batch?: number) {
  const { store } = window
  // URL options can override fields like port with arbitrary JSON. Forward
  // all options, typing only the parser guarantees and the pane selection.
  const tabOptions: QuickConnectTab = {
    ...opts,
    from: 'quickConnect',
    batch
  }

  delete window.openTabBatch
  store.addTab(tabOptions)
}

export default function QuickConnect ({ batch, inputOnly }: Props) {
  const [showInput, setShowInput] = useState(false)
  const [{ value: inputValue, encoded }, setInput] = useState<InputState>({ value: '' })
  const inputRef = useRef<InputRef>(null)
  const credentials = isRemote(inputValue) && inputValue.match(/^(\s*electerm(?:-remote)?:\/\/:)[^?]+@/i)
  const maskedPrefix = credentials ? credentials[1] + REMOTE_PASSWORD_MASK + '@' : ''
  const displayValue = credentials
    ? maskedPrefix + inputValue.slice(credentials[0].length)
    : inputValue

  // When inputOnly is true, always show the input (without auto-focus)
  useEffect(() => {
    if (inputOnly) {
      setShowInput(true)
    } else if (showInput && inputRef.current) {
      inputRef.current.focus()
    }
  }, [inputOnly, showInput])

  const handleToggle = () => {
    setShowInput(!showInput)
    if (showInput) {
      setInput({ value: '' })
    }
  }

  function handleChange (e: InputEvent<globalThis.HTMLInputElement>) {
    const { value, selectionStart } = e.currentTarget
    const { data, inputType } = e.nativeEvent || {}
    // The context menu replays a plain input event after the native edit.
    // The field has already been masked again by then.
    if (credentials && !inputType && value === displayValue) return
    // Only edits after the masked userinfo retain the original password.
    // Pasting a new link (even a masked preview) replaces it entirely.
    if (credentials && value.startsWith(maskedPrefix) && isRemote(value) && (data || inputType?.startsWith('delete')) &&
      (selectionStart ?? 0) - (data?.length || 0) >= maskedPrefix.length) {
      // A pasted address can replace the whole query. The encoding flag
      // belongs to the hidden password and must survive that edit.
      return setInput({
        value: credentials[0] + value.slice(maskedPrefix.length),
        encoded: encoded || encodedUserInfo.test(inputValue)
      })
    }
    setInput({ value })
  }

  function connectionString () {
    let link = inputValue.trim()
    if (encoded && !encodedUserInfo.test(link)) {
      link = link.replace(/\/+$/, '')
      link = link.includes('?') ? link.replace('?', '?encodedUserInfo=1&') : link + '?encodedUserInfo=1'
    }
    return link
  }

  const handleConnect = () => {
    const link = connectionString()
    if (!link) return
    const opts = window.store.parseQuickConnect(link)
    if (!opts) {
      return message.error('Format error, please check the input', 10)
    }

    connectWithOptions(opts, batch)
    setInput({ value: '' })
    setShowInput(false)
    return undefined
  }

  function renderInput () {
    if (!showInput && !inputOnly) {
      return null
    }
    const inputProps = {
      ref: inputRef,
      value: displayValue,
      // React skips onChange if a replacement looks identical to the mask.
      onInput: handleChange,
      onCopy: credentials ? event => copyFullSelection(event, () => copy(connectionString())) : undefined,
      className: 'width-100 quick-connect-input',
      onPressEnter: handleConnect,
      placeholder: 'ssh|rdp|vnc|electerm-remote|spice|serial|http|https://[username]:[password]@host:port?opts={...}',
      prefix: inputOnly ? <HelpIcon link={helpLink} /> : undefined
    } satisfies ComponentProps<typeof Input>
    const iconProps = {
      onClick: handleConnect,
      title: e('connect'),
      icon: <ArrowRightOutlined />
    }
    const iconsProps1 = {
      icon: <ThunderboltOutlined />
    }
    return (
      <Space.Compact className='pd1y pd2x width-100'>
        <Button
          {...iconsProps1}
        />
        {inputOnly ? <Input {...inputProps} /> : <InputAutoFocus {...inputProps} />}
        <Button
          {...iconProps}
        />
      </Space.Compact>
    )
  }
  const helpLink = 'https://electerm.org/blogs/bookmark-quick-connect/'

  // If inputOnly is true, don't show the button, just render input directly
  if (inputOnly) {
    return renderInput()
  }

  const btnProps = {
    onClick: handleToggle,
    icon: <ThunderboltOutlined />,
    title: e('quickConnect')
  }
  return (
    <>
      <Button
        {...btnProps}
      >
        <span className='mg1r'>{e('quickConnect')}</span>
        <HelpIcon link={helpLink} />
      </Button>
      {renderInput()}
    </>
  )
}
