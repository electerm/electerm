import { Button, Input, Space } from 'antd'
import { CopyOutlined } from '@ant-design/icons'
import { copy, copyFullSelection } from '../../common/clipboard'
import { terminalRemoteType } from '../../common/constants'
import { stringifyQuickConnect } from '../../common/quick-connect-string'
import { passwordLabel } from './labels'

const e = window.translate

export interface LanEndpoint {
  host: string
  displayHost: string
  port: number
}

export default function RemoteQuickConnect ({ host, displayHost, port, temporary }: LanEndpoint & { temporary: string }) {
  const label = `${e('quickConnect')} · ${passwordLabel('temporary')}`
  const format = (host: string) => stringifyQuickConnect({ type: terminalRemoteType, host, port, password: temporary })
  return <CopyField label={label} value={format(host)} display={format(displayHost)} />
}

export function CopyField ({ label, value, display = value }: { label: string, value: string, display?: string }) {
  const copyLabel = `${e('copy')} · ${label}`
  const copyLink = () => copy(value)

  return (
    <>
      <span>{label}</span>
      <Space.Compact block className='remote-quick-connect'>
        <Input
          readOnly aria-label={label} autoComplete='off' value={display}
          onFocus={ev => ev.target.select()}
          onCopy={event => copyFullSelection(event, copyLink)}
        />
        <Button icon={<CopyOutlined />} title={copyLabel} aria-label={copyLabel} onClick={copyLink} />
      </Space.Compact>
    </>
  )
}
