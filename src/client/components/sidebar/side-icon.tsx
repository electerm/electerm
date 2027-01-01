import classNames from 'classnames'
import type { ReactNode } from 'react'

interface Props {
  show?: boolean
  className?: string
  title?: string
  active?: boolean
  children: ReactNode
}

export default function SideIcon (props: Props) {
  const {
    show,
    className,
    title = '',
    active,
    children
  } = props
  if (show === false) {
    return null
  }
  const cls = classNames(className, 'control-icon-wrap', {
    active
  })
  return (
    <div
      className={cls}
      title={title}
    >
      {children}
    </div>
  )
}
