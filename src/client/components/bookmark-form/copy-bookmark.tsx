/**
 * Copy connection details or the whole bookmark.
 */
import { useState } from 'react'
import { Button, Dropdown, type MenuProps } from 'antd'
import { CopyOutlined, ShareAltOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { terminalRemoteType } from '../../common/constants'
import { maskIPv4 } from '../../common/is-ip'
import { stringifyQuickConnect } from '../../common/quick-connect-string'
import { credentialMask, redactCredential } from '../ai/agent-redaction'
import type { BookmarkFormValues } from '../../types/bookmark-form'

const e = window.translate

const maxLen = 50

interface Props {
  getValues: () => BookmarkFormValues | null | undefined
}

function sftpLink ({ type = 'ssh', host, port, username, startDirectory = '' }: BookmarkFormValues) {
  if (type !== 'ssh' || !host) {
    return ''
  }
  const user = username ? encodeURIComponent(username) + '@' : ''
  const hostname = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const portPart = port && Number(port) !== 22 ? ':' + port : ''
  const path = startDirectory && startDirectory.split('/').map(encodeURIComponent).join('/')
  return `sftp://${user}${hostname}${portPart}${path ? '/' + path.replace(/^\//, '') : ''}`
}

function oneLine (str: string) {
  const s = String(str || '').replace(/\s+/g, ' ').trim()
  return s.length > maxLen ? s.slice(0, maxLen) + '...' : s
}

function label (name: string, value: string) {
  return (
    <span title={value}>
      <b className='mg1r'>{name}</b>
      <span>{oneLine(value)}</span>
      <CopyOutlined className='mg1l' />
    </span>
  )
}

// The menu shows its values on screen, so credentials are masked there.
function withoutCredentials (values: BookmarkFormValues): BookmarkFormValues {
  return JSON.parse(JSON.stringify(values, (key, value: unknown) => value ? redactCredential(key, value) : value))
}

export default function CopyBookmark ({ getValues }: Props) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<MenuProps['items']>([])

  const getStrings = (values: BookmarkFormValues = getValues() || {}) => {
    return {
      sftp: sftpLink(values),
      quickConnect: stringifyQuickConnect(values),
      json: JSON.stringify(values, null, 2)
    }
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      return
    }
    const values = withoutCredentials(getValues() || {})
    const { sftp, quickConnect, json } = getStrings(values)
    const hideIP = values.type === terminalRemoteType && window.store.config.hideIP
    const preview = hideIP ? maskIPv4(quickConnect) ?? '' : quickConnect
    const items = [
      {
        key: 'quickConnect',
        disabled: !quickConnect,
        label: label(e('quickConnect'), preview.replaceAll(encodeURIComponent(credentialMask), credentialMask))
      },
      {
        key: 'json',
        label: label('JSON', hideIP ? maskIPv4(json) ?? '' : json)
      }
    ]
    if (sftp) {
      items.unshift({ key: 'sftp', label: label('SFTP URL', sftp) })
    }
    setItems(items)
  }

  const onClick: MenuProps['onClick'] = ({ key }) => {
    if (key !== 'sftp' && key !== 'quickConnect' && key !== 'json') return
    const value = getStrings()[key]
    if (value) {
      copy(value)
    }
    setOpen(false)
  }

  return (
    <Dropdown
      menu={{ items, onClick }}
      open={open}
      onOpenChange={onOpenChange}
      trigger={['click']}
      placement='bottomRight'
      classNames={{ root: 'bookmark-copy-menu' }}
    >
      <Button type='text' icon={<ShareAltOutlined />} aria-label={e('copy')} title={e('copy')} />
    </Dropdown>
  )
}
