import { useState } from 'react'
import { Button, Modal, Space } from 'antd'
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons'
import QuickCommandForm from '../../quick-commands/quick-commands-form-elem'
import { bookmarkCommandLabel } from '../../../common/quick-command-steps'

const e = window.translate

function commandSummary (item) {
  const steps = item.commands || []
  if (steps.length > 1) {
    return `${e('steps')} (${steps.length})`
  }
  const [step] = steps
  return step?.command || step?.key || step?.text || item.command
}

export default function BookmarkQuickCommands ({ value, onChange, quickCommandTags }) {
  const commands = value || []
  const [editingIndex, setEditingIndex] = useState(null)
  const editing = commands[editingIndex]
  const close = () => setEditingIndex(null)

  function save (update) {
    if (editing) {
      const next = { ...editing, ...update }
      delete next.command
      onChange(commands.map((item, index) => index === editingIndex ? next : item))
    } else {
      onChange([...commands, update])
    }
    close()
  }

  return (
    <>
      {commands.map((item, index) => {
        const name = bookmarkCommandLabel(item, index, e('quickCommand'))
        return (
          <div className='pd1b' key={item.id || index}>
            <Space wrap>
              <Button
                icon={<EditOutlined />}
                aria-label={`${e('edit')} ${name}`}
                onClick={() => setEditingIndex(index)}
              >
                {name}
              </Button>
              <span className='wordbreak'>{commandSummary(item)}</span>
              <Button
                type='text'
                danger
                aria-label={`${e('del')} ${name}`}
                icon={<DeleteOutlined />}
                onClick={() => onChange(commands.filter((_, i) => i !== index))}
              />
            </Space>
          </div>
        )
      })}
      <Button type='dashed' block icon={<PlusOutlined />} onClick={() => setEditingIndex(commands.length)}>
        {e('newQuickCommand')}
      </Button>
      {editingIndex !== null && (
        <Modal
          open
          title={editing ? bookmarkCommandLabel(editing, editingIndex, e('quickCommand')) : e('newQuickCommand')}
          width={800}
          footer={null}
          onCancel={close}
        >
          <QuickCommandForm
            formData={editing || {}}
            quickCommandTags={quickCommandTags}
            onSave={save}
            requireCommand
          />
        </Modal>
      )}
    </>
  )
}
