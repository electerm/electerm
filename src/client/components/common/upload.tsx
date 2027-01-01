/**
 * Custom Upload component that uses Electron's native file dialog
 * This replaces antd Upload to get absolute file paths instead of browser-based file selection
 */

import { PureComponent, type CSSProperties, type ReactNode } from 'react'
import { getLocalFileInfo } from '../sftp/file-read'
import { openDialog } from '../../services/dialogs.ts'
import type { OpenDialogResult } from '../../types/platform'

type BrowserFile = Extract<OpenDialogResult, { fileContent: string }> & { filePath?: undefined }
interface LocalFile {
  filePath: string
  path: string
  fileContent?: undefined
}
export type SelectedFile = BrowserFile | LocalFile

interface Props {
  beforeUpload?: (file: SelectedFile) => void
  disabled?: boolean
  className?: string
  style?: CSSProperties
  children?: ReactNode
  fileList?: readonly SelectedFile[]
}

/**
 * Open a single file select dialog
 * Supports browser upload in web app mode
 * Returns null if cancelled.
 */
export const openFileSelect = async (): Promise<SelectedFile | null> => {
  const properties = [
    'openFile',
    'showHiddenFiles',
    'noResolveAliases',
    'treatPackageAsDirectory',
    'dontAddToRecent'
  ] as const
  const title = window.translate('chooseFile')
  const files = await openDialog({
    title,
    message: title,
    properties
  }).catch(() => false as const)
  if (!files) {
    return null
  }
  // Browser upload returns { fileContent, fileName }
  if (!Array.isArray(files)) {
    return files
  }
  if (!files.length) {
    return null
  }
  const filePath = files[0]
  const stat = await getLocalFileInfo(filePath)
  return { ...stat, filePath, path: filePath }
}

/**
 * Custom Upload component
 * Uses Electron's native file dialog for file selection
 * API compatible with antd Upload for the use cases in this project
 */
export default class Upload extends PureComponent<Props> {
  handleClick = async () => {
    const { beforeUpload, disabled } = this.props
    if (disabled) {
      return
    }
    const file = await openFileSelect()
    if (!file) {
      return
    }
    if (beforeUpload) {
      beforeUpload(file)
    }
  }

  render () {
    const {
      children,
      className,
      style,
      disabled
    } = this.props

    return (
      <div
        className={className}
        style={style}
        onClick={this.handleClick}
        role='button'
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
      >
        {children}
      </div>
    )
  }
}
