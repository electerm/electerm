/**
 * external link, will be opened with default browser
 */

import { memo, type ComponentPropsWithoutRef, type MouseEvent } from 'react'
import { LinkOutlined } from '@ant-design/icons'

window.openLink = (url) => {
  window.pre.openExternal(url)
}

type LinkProps = ComponentPropsWithoutRef<'a'> & { to: string }

function onClick (e: MouseEvent<globalThis.HTMLAnchorElement>, href: string) {
  e.preventDefault()
  window.pre.openExternal(href)
}

export default memo((props: LinkProps) => {
  const { to, children = '', ...rest } = props
  return (
    <a
      href={to}
      onClick={e => onClick(e, to)}
      {...rest}
    >
      {children} <LinkOutlined />
    </a>
  )
})
