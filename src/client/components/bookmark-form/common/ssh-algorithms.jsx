import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Form } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, HolderOutlined } from '@ant-design/icons'
import wsFetch from '../../../common/fetch-from-server'
import { formItemLayout } from '../../../common/form-layout'
import './ssh-algorithms.styl'

const labels = {
  kex: 'Key exchange (KEX)',
  serverHostKey: 'Host key',
  cipher: 'Cipher',
  hmac: 'MAC',
  compress: 'Compression'
}

function AlgorithmList ({ value, onChange, choices, name, id }) {
  const dragged = useRef(null)
  // An invalid imported list is still a custom setting until the user resets it.
  const custom = Array.isArray(value) ? value.length > 0 : value != null
  const names = Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()) : []
  const selected = custom ? [...new Set(names)] : choices.defaults[name]
  const customSummary = selected.length ? `${selected[0]} (${selected.length})` : 'Invalid algorithm list'
  const supported = choices.supported[name]
  const rows = [...new Set([...selected, ...supported])]

  function move (from, to) {
    if (from === null || from === to) return
    const next = [...selected]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    onChange(next)
  }

  return (
    <details className='ssh-algorithms' id={id}>
      <summary>{custom ? customSummary : window.translate('default')}</summary>
      <div className='ssh-algorithm-list'>
        {rows.map((item, index) => {
          const enabled = index < selected.length
          return (
            <div
              className='ssh-algorithm-row'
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
                onChange={e => onChange(e.target.checked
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
      <Button size='small' onClick={() => onChange(custom ? [] : [...selected])}>
        {custom ? window.translate('reset') : 'Use this list'}
      </Button>
    </details>
  )
}

export default function SshAlgorithms () {
  const [choices, setChoices] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    wsFetch({ action: 'ssh-algorithms' }).then(
      data => { if (active) setChoices(data) },
      err => { if (active) setError(err.message) }
    )
    return () => { active = false }
  }, [])
  if (!choices) return error ? <p role='alert'>{error}</p> : null
  return Object.entries(labels).map(([name, label]) => (
    <Form.Item key={name} {...formItemLayout} name={name} label={label}>
      <AlgorithmList choices={choices} name={name} />
    </Form.Item>
  ))
}
