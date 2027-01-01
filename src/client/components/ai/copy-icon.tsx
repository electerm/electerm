import type { MouseEvent } from 'react'
import { CopyOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'

const e = window.translate

interface Props {
  text: string
  className?: string
  title?: string
}

export default function CopyIcon ({ text, className = '', title }: Props) {
  function handleCopy (evt: MouseEvent) {
    // agent tool card header toggles expanded state on click
    evt.stopPropagation()
    copy(text)
  }

  if (!text) {
    return null
  }

  return (
    <CopyOutlined
      className={`copy-icon pointer iblock${className ? ' ' + className : ''}`}
      onClick={handleCopy}
      title={title || e('copy')}
    />
  )
}
