import {
  CheckOutlined,
  CloseOutlined
} from '@ant-design/icons'
import { lazy, type ChangeEvent } from 'react'
import { PanelSuspense } from '../common/lazy-boundary'
import InputAutoFocus from '../common/input-auto-focus'
import { getRandomDefaultColor } from '../../common/rand-hex-color.ts'
import { treeEditorRowHeight } from './tree-list-layout'

// antd ColorPicker (~52 kB minified) is only reachable from this inline row
// editor, which mounts when the user renames a bookmark. Keep it out of the
// startup bundle; the overlay renders nothing until then.
const AppearancePicker = lazy(() => import('../common/appearance-picker'))

export interface TreeEditor {
  top: number
  left: number
  title: string
  color: string
  icon: string
  handleTitleChange(event: ChangeEvent<globalThis.HTMLInputElement>): void
  handleColorChange(color: string): void
  handleIconChange(icon: string): void
  handleSubmit(): void
  handleCancel(): void
  selectall?: boolean
  hideRowKey?: string
  insertionGap?: { index: number, height: number }
}

export default function TreeListEditorOverlay ({ editor }: { editor: TreeEditor | null }) {
  if (!editor) {
    return null
  }

  const confirm = (
    <span>
      <CheckOutlined className='pointer' onClick={editor.handleSubmit} />
      <CloseOutlined className='mg1l pointer' onClick={editor.handleCancel} />
    </span>
  )
  // the same appearance control as the bookmark form, driven by the editor
  // state here instead of an antd Form
  const appearancePicker = (
    <PanelSuspense>
      <AppearancePicker
        color={editor.color || getRandomDefaultColor()}
        icon={editor.icon}
        onColorChange={editor.handleColorChange}
        onIconChange={editor.handleIconChange}
      />
    </PanelSuspense>
  )

  return (
    <div
      className='tree-list-editor-overlay'
      style={{
        top: editor.top,
        left: editor.left,
        height: treeEditorRowHeight
      }}
    >
      <InputAutoFocus
        value={editor.title}
        onChange={editor.handleTitleChange}
        onPressEnter={editor.handleSubmit}
        prefix={appearancePicker}
        suffix={confirm}
        selectall={editor.selectall}
      />
    </div>
  )
}
