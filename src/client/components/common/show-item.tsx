/**
 * show item in folder
 * // todo rerender check
 */

import { memo, type ComponentPropsWithoutRef, type MouseEvent } from 'react'
import { FolderOpenOutlined } from '@ant-design/icons'
// import { isMac } from '../../common/constants'
// import fs from '../../common/fs'

type LinkProps = ComponentPropsWithoutRef<'a'> & { to: string }

function onClick (e: MouseEvent<globalThis.HTMLAnchorElement>, href: string) {
  e.preventDefault()
  window.pre.showItemInFolder(href)
}

export default memo((props: LinkProps) => {
  const { to, children = '', ...rest } = props
  return (
    <a
      href={to}
      onClick={e => onClick(e, to)}
      {...rest}
    >
      {children} <FolderOpenOutlined />
    </a>
  )
})
