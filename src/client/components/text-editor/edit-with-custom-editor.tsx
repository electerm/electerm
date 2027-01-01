/**
 * Edit with custom editor - input + button component
 */

import { Button, Input, Space } from 'antd'
import { useCustomEditorAutoOpen, useCustomEditorCommand } from './custom-editor'

const e = window.translate

interface Props {
  loading?: boolean
  editWithCustom(command: string): void
}

export default function EditWithCustomEditor ({ loading, editWithCustom }: Props) {
  const [editorCommand, setEditorCommand] = useCustomEditorCommand()
  const [autoOpen, setAutoOpen] = useCustomEditorAutoOpen()

  function handleClick () {
    const cmd = editorCommand.trim()
    if (cmd) {
      editWithCustom(cmd)
    }
  }

  if (window.et.isWebApp) {
    return null
  }

  return (
    <Space.Compact className='mg1b'>
      <Button
        type='primary'
        disabled={loading || !editorCommand.trim()}
        onClick={handleClick}
      >
        {e('editWith')}
      </Button>
      <Input
        value={editorCommand}
        onChange={event => setEditorCommand(event.target.value)}
        disabled={loading}
      />
      <Button
        type={autoOpen ? 'primary' : 'default'}
        disabled={loading}
        onClick={() => setAutoOpen(!autoOpen)}
      >
        {e('autoOpen')}: {autoOpen ? 'On' : 'Off'}
      </Button>
    </Space.Compact>
  )
}
