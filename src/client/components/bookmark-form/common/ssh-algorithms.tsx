import { useEffect, useId, useRef, useState, type ComponentRef } from 'react'
import { Alert, Button, Checkbox, Form, Input, Modal } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, HolderOutlined } from '@ant-design/icons'
import wsFetch from '../../../common/fetch-from-server'
import { errorText } from '../../../common/error-text'
import { formItemLayout } from '../../../common/form-layout'
import './ssh-algorithms.styl'

const labels = [
  ['kex', 'Key exchange (KEX)'],
  ['serverHostKey', 'Host key'],
  ['cipher', 'Cipher'],
  ['hmac', 'MAC'],
  ['compress', 'Compression']
] as const

type AlgorithmName = typeof labels[number][0]
type AlgorithmLists = Record<AlgorithmName, string[]>

export interface AlgorithmChoices {
  defaults: AlgorithmLists
  supported: AlgorithmLists
}

interface EditorProps {
  selected: string[]
  supported: string[]
  label: string
  onChange?: (names: string[]) => void
}

interface ListProps {
  name: AlgorithmName
  label: string
  choices: AlgorithmChoices
  // Form.Item may inject malformed lists from imported bookmarks.
  value?: unknown
  id?: string
  onChange?: (names: string[]) => void
}

function AlgorithmTextEditor ({ selected, supported, label, onChange }: EditorProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const textarea = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const errorId = useId()
  const names = [...new Set((draft ?? '').split(/[\s,]+/).filter(Boolean))]
  const unsupported = names.filter(name => !supported.includes(name))
  const unknown = unsupported.filter(name => !selected.includes(name))
  const retained = unsupported.filter(name => selected.includes(name))
  const invalid = unknown.length > 0
  return (
    <>
      <Button size='small' onClick={() => setDraft(selected.join('\n'))}>
        {window.translate('editWithTextEditor')}
      </Button>
      <Modal
        open={draft !== null}
        title={label}
        afterOpenChange={open => { if (open) textarea.current?.focus() }}
        okText={window.translate('apply')}
        okButtonProps={{ disabled: !names.length || invalid }}
        onOk={() => {
          onChange?.(names)
          setDraft(null)
        }}
        onCancel={() => setDraft(null)}
      >
        <label>
          Enter algorithm names in preference order, separated by commas or new lines.
          <Input.TextArea
            ref={textarea}
            autoSize={{ minRows: 4, maxRows: 12 }}
            autoCapitalize='off'
            autoCorrect='off'
            autoComplete='off'
            spellCheck={false}
            status={invalid ? 'error' : undefined}
            aria-invalid={invalid}
            aria-describedby={invalid ? errorId : undefined}
            value={draft ?? ''}
            onChange={e => setDraft(e.target.value)}
          />
        </label>
        {invalid && (
          <Alert
            id={errorId} className='ssh-algorithm-feedback' type='error' showIcon
            title='Remove or correct these unsupported names'
            description={unknown.join(', ')}
          />
        )}
        {retained.length > 0 && (
          <p className='ssh-algorithm-feedback'>
            Saved names unavailable on this backend: {retained.join(', ')}
          </p>
        )}
        <details className='ssh-algorithm-supported'>
          <summary>Supported algorithms ({supported.length})</summary>
          <ul>{supported.map(name => <li key={name}>{name}</li>)}</ul>
        </details>
      </Modal>
    </>
  )
}

function AlgorithmList ({ value, onChange, choices, name, label, id }: ListProps) {
  const [renderEditor, setRenderEditor] = useState(false)
  const dragged = useRef<number | null>(null)
  // An invalid imported list is still a custom setting until the user resets it.
  const custom = Array.isArray(value) ? value.length > 0 : value != null
  const names = Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string' && !!item.trim()) : []
  const selected = custom ? [...new Set(names)] : choices.defaults[name]
  const customSummary = selected.length ? `${selected[0]} (${selected.length})` : 'Invalid algorithm list'
  const supported = choices.supported[name]
  const rows = renderEditor ? [...new Set([...selected, ...supported])] : []

  function move (from: number | null, to: number) {
    if (from === null || from === to) return
    const next = [...selected]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    onChange?.(next)
  }

  return (
    <details
      className='ssh-algorithms' id={id}
      onToggle={renderEditor ? undefined : event => { if (event.currentTarget.open) setRenderEditor(true) }}
    >
      <summary>{custom ? customSummary : window.translate('default')}</summary>
      {renderEditor && <AlgorithmTextEditor selected={selected} supported={supported} label={label} onChange={onChange} />}
      <div className='ssh-algorithm-list'>
        {rows.map((item, index) => {
          const enabled = index < selected.length
          return (
            <div
              className='ssh-algorithm-row'
              data-touch-drop={enabled ? 'algorithm' : undefined}
              key={item}
              onDragOver={e => { if (enabled && dragged.current !== null) e.preventDefault() }}
              onDrop={e => {
                e.preventDefault()
                if (enabled) move(dragged.current, index)
                dragged.current = null
              }}
            >
              <Checkbox
                checked={enabled}
                disabled={enabled && selected.length === 1}
                onChange={e => onChange?.(e.target.checked
                  ? [...selected, item]
                  : selected.filter(other => other !== item))}
              >
                {item}{!supported.includes(item) && ' (unsupported)'}
              </Checkbox>
              {enabled && (
                <span className='ssh-algorithm-order'>
                  <Button
                    type='text' size='small' disabled={index === 0}
                    aria-label={`Move ${item} up`} icon={<ArrowUpOutlined />}
                    onClick={() => move(index, index - 1)}
                  />
                  <Button
                    type='text' size='small' disabled={index === selected.length - 1}
                    aria-label={`Move ${item} down`} icon={<ArrowDownOutlined />}
                    onClick={() => move(index, index + 1)}
                  />
                  <span
                    className='drag' draggable
                    data-touch-drag='algorithm'
                    data-touch-label={item}
                    onDragStart={e => {
                      dragged.current = index
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', item)
                    }}
                    onDragEnd={() => { dragged.current = null }}
                  >
                    <HolderOutlined />
                  </span>
                </span>
              )}
            </div>
          )
        })}
      </div>
      {custom && (
        <Button size='small' onClick={() => onChange?.([])}>{window.translate('reset')}</Button>
      )}
    </details>
  )
}

export default function SshAlgorithms () {
  const [choices, setChoices] = useState<AlgorithmChoices | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    wsFetch<AlgorithmChoices>({ action: 'ssh-algorithms' }).then(
      data => { if (active) setChoices(data) },
      (err: unknown) => { if (active) setError(errorText(err)) }
    )
    return () => { active = false }
  }, [])
  if (!choices) return error ? <p role='alert'>{error}</p> : null
  return labels.map(([name, label]) => (
    <Form.Item key={name} {...formItemLayout} name={name} label={label}>
      <AlgorithmList choices={choices} name={name} label={label} />
    </Form.Item>
  ))
}
