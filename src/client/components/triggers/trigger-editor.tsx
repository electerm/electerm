/**
 * Reusable declarative-trigger editor.
 * Controlled component: props { value, onChange }.
 * Used by bookmark form tab, footer session modal and anywhere else.
 * Supports UI editing, JSON editing and built-in presets.
 */
import { useState } from 'react'
import {
  Button,
  Switch,
  Modal,
  Form,
  Input,
  Dropdown,
  Popconfirm,
  Empty,
  Tag,
  Tooltip,
  message
} from 'antd'
import {
  PlusOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  CodeOutlined,
  ThunderboltOutlined
} from '@ant-design/icons'
import TriggerForm, { buildTriggerFromFormValues, type TriggerValues } from './trigger-form.tsx'
import {
  triggerPresets,
  buildTriggerFromPreset,
  buildEmptyTrigger
} from '../terminal/automation/trigger-presets.ts'
import { validateTriggers } from '../terminal/automation/trigger-engine.ts'
import uid from '../../common/uid'
import { errorText } from '../../common/error-text'
import type { TriggerInput } from '../../store/trigger'

const e = window.translate

interface Props {
  value?: readonly TriggerInput[] | null
  onChange?: (rules: TriggerInput[]) => void
}

export function matchSummary (t: TriggerInput) {
  const type = t.match?.type === 'regex' ? 're' : 'text'
  const v = t.match?.value || ''
  const short = v.length > 42 ? v.slice(0, 42) + '…' : v
  return `[${type}] ${short}`
}

export function actionSummary (t: TriggerInput) {
  if (t.action?.type === 'notify') {
    return 'notify'
  }
  const v = t.action?.value || ''
  const short = v.length > 24 ? v.slice(0, 24) + '…' : JSON.stringify(v)
  return `send ${short}${t.sendEnter === false ? '' : ' +⏎'}`
}

export default function TriggerEditor ({ value, onChange }: Props) {
  const list: readonly TriggerInput[] = Array.isArray(value) ? value : []
  const [editing, setEditing] = useState<TriggerInput | null>(null)
  const [jsonOpen, setJsonOpen] = useState(false)
  const [jsonText, setJsonText] = useState('')
  const [form] = Form.useForm<TriggerValues>()

  const emit = (next: TriggerInput[]) => {
    onChange?.(next)
  }

  const handleToggle = (id: TriggerInput['id'], enabled: boolean) => {
    emit(list.map(t => t.id === id ? { ...t, enabled } : t))
  }

  const handleDel = (id: TriggerInput['id']) => {
    emit(list.filter(t => t.id !== id))
  }

  const handleDuplicate = (item: TriggerInput) => {
    const copy: TriggerInput = JSON.parse(JSON.stringify(item))
    copy.id = uid()
    copy.name = (item.name || '') + ' (copy)'
    emit([...list, copy])
  }

  const openAdd = () => {
    setEditing(buildEmptyTrigger(uid))
  }

  const openEdit = (item: TriggerInput) => {
    setEditing(JSON.parse(JSON.stringify(item)))
  }

  const handlePreset = ({ key }: { key: string }) => {
    const preset = triggerPresets[Number(key)]
    if (!preset) {
      return
    }
    emit([...list, buildTriggerFromPreset(preset, uid)])
    message.success('OK')
  }

  const handleSaveEdit = async () => {
    if (!editing) return
    try {
      const v = await form.validateFields()
      const next = buildTriggerFromFormValues(editing, v)
      const errors = validateTriggers([next])
      if (errors.length) {
        message.error(errors[0])
        return
      }
      const exists = list.some(t => t.id === next.id)
      emit(exists ? list.map(t => t.id === next.id ? next : t) : [...list, next])
      setEditing(null)
    } catch (err) {
      // validation failed, keep modal open
    }
  }

  const openJson = () => {
    setJsonText(JSON.stringify(list, null, 2))
    setJsonOpen(true)
  }

  const applyJson = () => {
    let parsed: unknown
    try {
      parsed = JSON.parse(jsonText)
    } catch (err) {
      message.error('Invalid JSON: ' + errorText(err))
      return
    }
    if (!Array.isArray(parsed)) {
      message.error('JSON must be an array')
      return
    }
    const normalized = parsed.map((t: TriggerInput | null) => ({
      ...t,
      id: t?.id || uid()
    }))
    const errors = validateTriggers(normalized)
    if (errors.length) {
      message.error(errors[0])
      return
    }
    emit(normalized)
    setJsonOpen(false)
    message.success('OK')
  }

  const presetMenu = {
    items: triggerPresets.map((p, i) => ({
      key: String(i),
      label: p.name
    })),
    onClick: handlePreset
  }

  return (
    <div className='trigger-editor'>
      <div className='pd1b' style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button
          size='small'
          type='primary'
          icon={<PlusOutlined />}
          onClick={openAdd}
        >
          {e('new')}
        </Button>
        <Dropdown menu={presetMenu} trigger={['click']}>
          <Button size='small' icon={<ThunderboltOutlined />}>
            {e('presets')}
          </Button>
        </Dropdown>
        <Button
          size='small'
          icon={<CodeOutlined />}
          onClick={openJson}
        >
          JSON
        </Button>
      </div>
      {
        !list.length
          ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No triggers yet — add one or pick a preset' />
          : list.map(t => (
            <div
              key={t.id}
              className='trigger-item pd1x pd1y mg1b'
              style={{ border: '1px solid var(--border, #333)', borderRadius: 4 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Switch
                  size='small'
                  checked={t.enabled !== false}
                  onChange={(v) => handleToggle(t.id, v)}
                />
                <b className='elli' style={{ flex: 1 }} title={t.name}>
                  {t.name || 'Unnamed'}
                </b>
                <Tag>{t.mode || 'cooldown'}</Tag>
                <Tooltip title={e('edit')}>
                  <EditOutlined className='pointer' onClick={() => openEdit(t)} />
                </Tooltip>
                <Tooltip title={e('duplicate')}>
                  <CopyOutlined className='pointer' onClick={() => handleDuplicate(t)} />
                </Tooltip>
                <Popconfirm
                  title={e('del')}
                  onConfirm={() => handleDel(t.id)}
                >
                  <DeleteOutlined className='pointer' />
                </Popconfirm>
              </div>
              <div className='mg1t small muted elli' title={matchSummary(t) + ' → ' + actionSummary(t)}>
                {matchSummary(t)} → {actionSummary(t)}
              </div>
            </div>
          ))
      }
      <Modal
        open={!!editing}
        title={(editing?.name ? e('edit') : e('new')) + ' ' + e('triggers')}
        onCancel={() => setEditing(null)}
        onOk={handleSaveEdit}
        destroyOnHidden
        width={640}
      >
        {editing ? <TriggerForm form={form} initial={editing} /> : null}
      </Modal>
      <Modal
        open={jsonOpen}
        title='JSON'
        onCancel={() => setJsonOpen(false)}
        onOk={applyJson}
        destroyOnHidden
        width={640}
      >
        <Input.TextArea
          rows={14}
          value={jsonText}
          onChange={(ev) => setJsonText(ev.target.value)}
          spellCheck={false}
          style={{ fontFamily: 'monospace' }}
        />
        <div className='mg1t small muted'>
          JSON array of trigger rules. Invalid regex or missing match will be rejected.
        </div>
      </Modal>
    </div>
  )
}
