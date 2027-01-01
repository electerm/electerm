/**
 * file/folder icon by ext or name
 */

import { getIconForFile, getIconForFolder } from 'electerm-icons'
import type { DirectoryFile } from '../../types/sftp-view'
import type { ComponentProps } from 'react'

type Props = ComponentProps<'img'> & { file: Pick<DirectoryFile, 'name' | 'isDirectory'> }

export default function FileIcon ({ file, ...extra }: Props) {
  const { extIconPath } = window.pre
  const name = file.isDirectory
    ? getIconForFolder(file.name)
    : getIconForFile(file.name)
  // const svg = <img src={iconPath + name} alt='' />
  return (
    <img
      src={extIconPath + name}
      height={16}
      alt=''
      {...extra}
    />
  )
}
